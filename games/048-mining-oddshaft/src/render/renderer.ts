import { BAND_NAMES, CORE_TREMOR_MULT, DAY_TICKS, DEPTH, RAIN_BANDS, RULES, SCAFFOLD_RELIEF, TREMOR_BONUS_FULL_AT, TREMOR_CAP, WIDTH, bandOf, caveInChanceOver } from '../core/game';
import { TILE, type GameState } from '../core/types';
import * as SP from './sprites';
import * as JU from './juice';

/** 046: 1マス36px（タッチで読める大きさ）。縦は15マス見える */
const TILE_PX = 36;
const VIEW_H = 15;
const GAUGE_W = 176;
const HUD_PX = 104;
const T = TILE_PX;

const GEM: Record<number, string> = {
  [TILE.ORE_COPPER]: '#d9822b',
  [TILE.ORE_IRON]: '#b9c7d1',
  [TILE.ORE_GOLD]: '#f4d03f',
  [TILE.ORE_CRYSTAL]: '#7fe3f0',
  [TILE.CORE]: '#e05ad8',
};
const DEBRIS: Record<number, string[]> = {
  [TILE.DIRT]: ['#7a5534', '#5e4027', '#8c6440'],
  [TILE.ROCK]: ['#8a8a8a', '#6a6a6a', '#a0a0a0'],
  [TILE.ORE_COPPER]: ['#d9822b', '#8a8a8a', '#f0a050'],
  [TILE.ORE_IRON]: ['#b9c7d1', '#8a8a8a', '#e0e8ee'],
  [TILE.ORE_GOLD]: ['#f4d03f', '#8a8a8a', '#fff1a0'],
  [TILE.ORE_CRYSTAL]: ['#7fe3f0', '#8a8a8a', '#d0fbff'],
  [TILE.CORE]: ['#e05ad8', '#ffb0f5'],
  [TILE.RIFT]: ['#fff27a', '#e05ad8'],
  [TILE.WET]: ['#4aa3ff', '#bfe0ff', '#2b5a8a'],
};

/** 揺れの値を色にする（緑→黄→赤） */
function tremorColor(t: number): string {
  if (t < 20) return '#4caf6a';
  if (t < 50) return '#c9d14a';
  if (t < 80) return '#e0a03d';
  return '#e05a3d';
}

/** 048 v0.2.0: ☂ の2行（HUD では大きな字で2行に分ける）。[今日の天気, 明日の予報と今日の樋] */
export function weatherLines(s: GameState): [string, string] {
  const w = s.weather;
  const day = `${w.day + 1}日目/${w.days}（残り${Math.ceil(w.dayTicksLeft / 10)}秒）`;
  if (w.mode <= 0) return [`${day} ☂ 雨なし`, ''];
  const today = w.rainToday !== null ? `今日は${BAND_NAMES[w.rainToday]}に雨（泥: 歩き${RULES.rainWalk}倍・掘り×${RULES.rainDig}）` : '今日は晴れ';
  const tr = w.wetFrom === 'trough' ? `  樋 ${troughCountText(s)}（¥${w.troughCost}・T）` : '';
  return [`${day} ☂ ${today}`, `${forecastText(s)}${tr}`];
}
/** 046: ☂ の行（スマホ確認ページで使う。2行をつないだもの） */
export function rainLine(s: GameState): string {
  const [a, b] = weatherLines(s);
  return b ? `${a}  ${b}` : a;
}

/** 048: 明日の予報の文（確かな予報・確率つき・見えない） */
export function forecastText(s: GameState): string {
  const w = s.weather;
  if (w.day + 1 >= w.days) return '明日は無い';
  if (w.oddsTomorrow) return `明日 雨なら 西${pct(w.oddsTomorrow[0])}・東${pct(w.oddsTomorrow[1])}（雨は${pct(w.rainChance)}の日）`;
  if (w.forecastHidden) return '明日の雨は分からない';
  return w.rainTomorrow !== null ? `明日は${BAND_NAMES[w.rainTomorrow]}に雨` : '明日は晴れ';
}
/** 048: 今日据えた樋の数（上限があれば n/上限、無ければ帯ごと） */
export function troughCountText(s: GameState): string {
  const w = s.weather;
  if (w.troughMax < 50) return `${w.troughsToday}/${w.troughMax}`;
  // 048 v0.2.0: 同じ帯の樋は水を分け合う。次に据えた樋の壁の数も出す
  if (w.troughDecay > 0)
    return [0, 1]
      .map((b) => {
        const c = w.troughCostNext?.[b] ?? w.troughCost;
        return `${BAND_NAMES[b]}${w.troughsTodayBand[b]}（次 壁${w.troughWallsNext[b]}${c !== w.troughCost ? `・¥${c}` : ''}）`;
      })
      .join('・');
  return `西${w.troughsTodayBand[0]}・東${w.troughsTodayBand[1]}`;
}
/** 048: 0.7 → "70%" */
export function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}
/** 048: 帯bandに明日降る見込み（確かな予報なら 1/0、確率つきならその%、見えない・晴れなら null） */
export function bandChance(s: GameState, band: number): number | null {
  const w = s.weather;
  if (w.oddsTomorrow) return w.oddsTomorrow[band];
  if (w.forecastHidden || w.rainTomorrow === null) return null;
  return w.rainTomorrow === band ? 1 : 0;
}

/** 048 v0.3.0: 今いる帯に次の1つを据えた時の見込みの札（「次の樋 壁2×70%＝1.4  ¥20」）。据えられない・見込みが無い時は null */
export function nextTroughNote(s: GameState): { text: string; ev: number; cost: number } | null {
  const w = s.weather;
  const b = bandOf(s.player.x);
  if (b < 0 || troughReason(s) !== null) return null;
  const walls = w.troughWallsNext[b];
  const cost = w.troughCostNext?.[b] ?? w.troughCost;
  const split = cost !== w.troughCost ? '（2帯目）' : '';
  if (w.oddsTomorrow) {
    const ev = w.oddsTomorrow[b] * w.rainChance * walls;
    return { text: `次の樋 壁${walls}×${pct(w.oddsTomorrow[b] * w.rainChance)}＝${ev.toFixed(1)}  ¥${cost}${split}`, ev, cost };
  }
  if (w.forecastHidden) return { text: `次の樋 壁${walls}（どちらに降るか不明）¥${cost}${split}`, ev: walls * 0.35, cost };
  return { text: `次の樋 壁${walls}${w.rainTomorrow === b ? '×明日雨' : '（明日は降らない）'} ¥${cost}${split}`, ev: w.rainTomorrow === b ? walls : 0, cost };
}

/** 046 v0.2.0: 今いるマスに樋を据えられない理由（据えられるならnull）。盤面の上に一瞬出す・ゲージの下にも出す */
export function troughReason(s: GameState): string | null {
  const w = s.weather;
  const p = s.player;
  if (w.wetFrom !== 'trough' || w.mode <= 0) return '樋は無い（雨なし）';
  if (p.y === 0) return '地上には据えられない';
  if (bandOf(p.x) < 0) return '真ん中の列は屋根（濡れない）';
  if (p.y < w.troughMinY) return `浅すぎる（深さ${w.troughMinY}から）`;
  if (w.troughsToday >= w.troughMax) return `今日はもう${w.troughMax}つ据えた`;
  const cost = w.troughCostNext?.[bandOf(p.x)] ?? w.troughCost;
  if (p.money < cost) return `お金が足りない（¥${cost}）`;
  if (s.map.troughs.some((t) => t.x === p.x && t.y === p.y)) return 'ここにはもう樋がある';
  if (w.troughWallsNext[bandOf(p.x)] <= 0) return `${BAND_NAMES[bandOf(p.x)]}の帯は水を分け合いきった（壁0）`;
  return null;
}

/** 046 v0.2.0: (x,y)が今日、当たった樋のまわりで泥にならないか */
function isDry(s: GameState, x: number, y: number): boolean {
  const w = s.weather;
  return w.troughDry > 0 && w.dry.some((d) => Math.abs(d.x - x) + Math.abs(d.y - y) <= w.troughDry);
}

interface Banner {
  text: string;
  sub: string;
  color: string;
  at: number;
}

/**
 * 046 の描画。2026-12-02 の手触りの土台（毎フレーム描画・補間・振り・粒子・数字・揺れ・明かり・節目の帯）を全部入れ、
 * 新しい要素（雨の帯・予報の点線・樋・濡れた鉱脈・泥）は専用の絵と演出にした。
 * 揺れの情報は 035 と同じく縦穴の右の1本のゲージに集約し、天気は下段HUDの ☂ の行1本にまとめる
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private shaftW = WIDTH * TILE_PX;
  private W: number;
  private H: number;
  private interp = new JU.Interp(100, 3.5);
  private cam = new JU.SmoothValue(9, 8);
  private parts = new JU.Particles(700);
  private floats = new JU.Floaters();
  private shake = new JU.Shake();
  private flash = new JU.Flash();
  private light = new JU.Light();
  private steps = new JU.Footprints(3500, 30, 0.45);
  private prev: GameState | null = null;
  private banner: Banner | null = null;
  private lastNow = 0;
  private swingAt = 0;
  private hurtAt = -1e9;
  /** フレームの数（Playwright で 60fps 前後を確かめる用） */
  frames = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.W = this.shaftW + GAUGE_W;
    this.H = VIEW_H * TILE_PX + HUD_PX;
    canvas.width = this.W;
    canvas.height = this.H;
    this.ctx = canvas.getContext('2d')!;
  }

  /** 046 v0.2.0: 樋を据えられなかった時、理由を自分の頭の上に一瞬出す（main.ts の T キーから） */
  denied(s: GameState, why: string): void {
    const p = s.player;
    this.floats.add((p.x + 0.5) * T, Math.max(p.y * T - 10, T * 1.05), `× ${why}`, '#ff9a8a', 14, 1.3);
    this.shake.add(0.04);
  }

  draw(s: GameState, now = performance.now()): void {
    const dt = Math.min(0.1, Math.max(0, (now - (this.lastNow || now)) / 1000));
    this.lastNow = now;
    this.frames++;
    if (this.prev && this.prev !== s) this.events(this.prev, s, now);
    this.prev = s;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);

    const ctx = this.ctx;
    const p = s.player;
    const pp = this.interp.get('p', p.x, p.y, now);
    const camTarget = Math.max(0, Math.min(DEPTH - VIEW_H, pp.y - Math.floor(VIEW_H / 3)));
    const camTop = this.cam.update(camTarget, dt);
    const camY = camTop * T;
    const off = this.shake.offset(now, 9);

    ctx.save();
    ctx.fillStyle = '#0b0b0f';
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.beginPath();
    ctx.rect(0, 0, this.shaftW, VIEW_H * T);
    ctx.clip();
    ctx.translate(Math.round(off.x), Math.round(off.y));

    const r0 = Math.floor(camTop);
    const dayK = 1 - s.weather.dayTicksLeft / DAY_TICKS; // 0=朝 → 1=日暮れ
    for (let y = r0; y <= Math.min(DEPTH - 1, r0 + VIEW_H); y++) {
      const sy = y * T - camY;
      for (let x = 0; x < WIDTH; x++) this.drawTile(s, x, y, x * T, sy, now, dayK);
      if (y % 10 === 0 && y > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.font = '10px sans-serif';
        ctx.fillText(`${y}`, 2, sy + 11);
      }
    }
    // 予報の帯（点線）と今日の雨の帯（青い幕）
    this.drawWeatherBands(s, camY, now, pp);
    // 足跡（泥）
    this.steps.draw(ctx, now, (x, y) => ({ x: (x + 0.5) * T, y: (y + 0.92) * T - camY }), '58,44,30', 3.4);
    // 足場・樋
    for (const sc of s.map.scaffolds) this.drawScaffold(sc.x * T, sc.y * T - camY);
    for (const tr of s.map.troughs) this.drawTrough(s, tr.x * T, tr.y * T - camY, tr.day, now, tr.x, tr.y);
    // 掘っている所のひび
    if (p.digging) this.drawCrack(p.digging, camY);
    // プレイヤー
    this.drawPlayerAt(s, pp, camY, now);
    // 雨粒・粒子・数字
    this.emitRain(s, camY, dt);
    this.parts.draw(ctx, 0, camY);
    // 地下の暗さ（深いほど暗い・日暮れはさらに暗い）とランプ
    const depthDark = Math.min(0.55, 0.12 + p.y * 0.004);
    const dusk = dayK > 0.8 ? (dayK - 0.8) / 0.2 : 0;
    const rainDim = s.weather.rainToday !== null ? 0.06 : 0;
    const spots: JU.LightSpot[] = [{ x: (pp.x + 0.5) * T, y: (pp.y + 0.4) * T - camY, r: T * 3.6, power: 1, flicker: 0.05 }];
    for (const w of s.map.wets) spots.push({ x: (w.x + 0.5) * T, y: (w.y + 0.5) * T - camY, r: T * 1.3, power: 0.6, flicker: 0.1 });
    for (const sc of s.map.scaffolds) spots.push({ x: (sc.x + 0.5) * T, y: (sc.y + 0.5) * T - camY, r: T * 1.6, power: 0.7, flicker: 0.12 });
    for (const r of s.map.rifts) spots.push({ x: (r.x + 0.5) * T, y: (r.y + 0.5) * T - camY, r: T * 1.2, power: 0.5 });
    if (camTop < 2) spots.push({ x: this.shaftW / 2, y: -camY + T * 0.5, r: T * 5, power: 1 - dusk * 0.5 });
    this.light.draw(ctx, -Math.round(off.x), -Math.round(off.y), this.shaftW, VIEW_H * T, Math.min(0.86, depthDark + dusk * 0.45 + rainDim), '#05060f', spots.map((sp) => ({ ...sp, x: sp.x + Math.round(off.x), y: sp.y + Math.round(off.y) })), now);
    // 046 v0.3.0: 節目の帯の文字が出ている間は、数字（+¥ など）を帯の下へ逃がす
    this.floats.avoid = this.banner ? { y0: T * 4 - 30 - Math.round(off.y), y1: T * 4 + 44 - Math.round(off.y) } : null;
    this.floats.draw(ctx, 0, camY);
    ctx.restore();
    // 046 v0.2.0: 日暮れ（残り6秒）は縁が橙→紺に沈む
    JU.duskVignette(ctx, this.shaftW, VIEW_H * T, dusk);
    this.drawBandTags(s);

    // 被弾の赤い縁
    const hurt = 1 - (now - this.hurtAt) / 600;
    if (hurt > 0) {
      const g = ctx.createRadialGradient(this.shaftW / 2, (VIEW_H * T) / 2, T * 3, this.shaftW / 2, (VIEW_H * T) / 2, T * 9);
      g.addColorStop(0, 'rgba(200,30,30,0)');
      g.addColorStop(1, `rgba(200,30,30,${0.55 * hurt})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.shaftW, VIEW_H * T);
    }
    this.drawCaveInText(s);
    this.drawBanner(now);
    this.drawGauge(s);
    this.drawLegendPanel(s);
    this.drawHud(s);
    if (s.phase === 'shop' && !s.over) this.drawShop(s);
    if (s.over) this.drawOver(s);
  }

  // ───────────── タイル ─────────────
  private drawTile(s: GameState, x: number, y: number, px: number, py: number, now: number, dayK: number): void {
    const ctx = this.ctx;
    const t = s.map.tiles[y * WIDTH + x];
    if (y === 0) {
      // 地上: 空（日暮れに橙→紺）と草
      const sky = dayK < 0.75 ? '#5d8fc4' : dayK < 0.9 ? '#d08a52' : '#2a2f55';
      const rain = s.weather.rainToday !== null && bandOf(x) === s.weather.rainToday;
      ctx.fillStyle = rain ? '#46607c' : sky;
      ctx.fillRect(px, py, T, T);
      ctx.fillStyle = '#4f8a3a';
      ctx.fillRect(px, py + T - 6, T, 6);
      if (x === 4) {
        // 真ん中の縦坑の屋根（雨が入らない）
        ctx.fillStyle = '#7a4b2a';
        ctx.beginPath();
        ctx.moveTo(px - 4, py + T - 10);
        ctx.lineTo(px + T / 2, py + 6);
        ctx.lineTo(px + T + 4, py + T - 10);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#5a3720';
        ctx.fillRect(px + 2, py + T - 10, 3, 10);
        ctx.fillRect(px + T - 5, py + T - 10, 3, 10);
      }
      return;
    }
    switch (t) {
      case TILE.FLOOR: {
        SP.tileFloor(ctx, px, py, T, x, y);
        if (x === 4) {
          ctx.fillStyle = 'rgba(120,80,40,0.18)';
          ctx.fillRect(px, py, T, T);
        }
        const k = s.map.trod[y * WIDTH + x];
        if (s.player.packSteps > 0 && k >= s.player.packSteps) {
          // 固めた坑道: 石畳
          ctx.fillStyle = 'rgba(70,86,108,0.85)';
          ctx.fillRect(px + 2, py + 2, T - 4, T - 4);
          ctx.strokeStyle = 'rgba(170,200,230,0.35)';
          ctx.beginPath();
          ctx.moveTo(px + 2, py + T / 2 + 0.5);
          ctx.lineTo(px + T - 2, py + T / 2 + 0.5);
          ctx.moveTo(px + T / 2 + 0.5, py + 2);
          ctx.lineTo(px + T / 2 + 0.5, py + T / 2);
          ctx.moveTo(px + T / 4 + 0.5, py + T / 2);
          ctx.lineTo(px + T / 4 + 0.5, py + T - 2);
          ctx.stroke();
        } else if (k > 0 && s.player.packSteps > 0) {
          const h = Math.round(((T - 4) * k) / s.player.packSteps);
          ctx.fillStyle = 'rgba(70,86,108,0.6)';
          ctx.fillRect(px + 2, py + T - 2 - h, T - 4, h);
        }
        // 今日掘った床（雨の帯）にはうっすら印（wetFrom=yesterday の対照で明日の候補）
        break;
      }
      case TILE.DIRT:
        SP.tileDirt(ctx, px, py, T, x, y);
        break;
      case TILE.ROCK:
        SP.tileRock(ctx, px, py, T, x, y);
        break;
      case TILE.RIFT: {
        SP.tileRift(ctx, px, py, T, now / 1000);
        const r = s.map.rifts.find((e) => e.x === x && e.y === y);
        if (r) {
          const left = Math.max(0, r.closesAt - s.tick);
          this.tag(`¥${r.value}`, px + 2, py + 11, '#fff27a');
          this.tag(`${(left / 10).toFixed(1)}`, px + 2, py + T - 3, left < 15 ? '#ff8080' : '#ffffff');
        }
        break;
      }
      case TILE.WET:
        this.drawWet(s, x, y, px, py, now);
        break;
      default:
        if (GEM[t]) {
          SP.tileOre(ctx, px, py, T, x, y, GEM[t]);
          if (t === TILE.CORE) JU.glowFrame(ctx, px + 1, py + 1, T - 2, T - 2, '#e05ad8', 0.5 + 0.5 * Math.sin(now / 260));
          else if (t === TILE.ORE_CRYSTAL || t === TILE.ORE_GOLD) {
            // きらめき
            const ph = (now / 900 + SP.hash01(x, y, 3)) % 1;
            if (ph < 0.12) {
              ctx.fillStyle = `rgba(255,255,255,${1 - ph / 0.12})`;
              const cx = px + 8 + SP.hash01(x, y, 5) * (T - 16);
              const cy = py + 8 + SP.hash01(x, y, 6) * (T - 16);
              ctx.fillRect(cx - 3, cy - 0.5, 6, 1);
              ctx.fillRect(cx - 0.5, cy - 3, 1, 6);
            }
          }
        }
    }
  }

  /** 046: 濡れた鉱脈（暗い濡れた石に青い脈・水の玉が光る・売値の札） */
  private drawWet(s: GameState, x: number, y: number, px: number, py: number, now: number): void {
    const ctx = this.ctx;
    SP.tileRock(ctx, px, py, T, x, y, '#3b4f66');
    ctx.strokeStyle = '#4aa3ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(px + 4, py + T * 0.3);
    ctx.quadraticCurveTo(px + T * 0.45, py + T * 0.55, px + T - 6, py + T * 0.4);
    ctx.moveTo(px + T * 0.3, py + T - 4);
    ctx.quadraticCurveTo(px + T * 0.5, py + T * 0.6, px + T * 0.7, py + T - 6);
    ctx.stroke();
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      const ph = (now / 1400 + i / 3 + SP.hash01(x, y, i)) % 1;
      const dx = px + 7 + SP.hash01(x, y, i + 9) * (T - 14);
      const dy = py + 6 + ph * (T - 10);
      ctx.fillStyle = `rgba(190,225,255,${0.9 - ph * 0.7})`;
      ctx.beginPath();
      ctx.ellipse(dx, dy, 2.2, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    JU.glowFrame(ctx, px + 1, py + 1, T - 2, T - 2, '#6fb6ff', 0.5 + 0.5 * Math.sin(now / 240 + x));
    const w = s.map.wets.find((e) => e.x === x && e.y === y);
    if (w) this.tag(`¥${w.value}`, px + 2, py + 11, '#bfe0ff');
  }

  private tag(text: string, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.font = 'bold 10px sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  /** 046: 今日の雨の帯（青い幕と縦の筋）と、明日の雨の予報（点線の枠と雲） */
  private drawWeatherBands(s: GameState, camY: number, now: number, pp?: { x: number; y: number }): void {
    const ctx = this.ctx;
    const w = s.weather;
    const top = Math.max(0, T - camY);
    const h = VIEW_H * T + 20;
    if (w.rainToday !== null) {
      const [x0, x1] = RAIN_BANDS[w.rainToday];
      // 046 v0.2.0: 自分のまわりと、当たった樋のまわり（泥にならない床）は幕に穴をあける
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 * T, top, (x1 - x0 + 1) * T, h);
      if (pp) {
        ctx.moveTo((pp.x + 0.5) * T + T * 0.85, (pp.y + 0.5) * T - camY);
        ctx.arc((pp.x + 0.5) * T, (pp.y + 0.5) * T - camY, T * 0.85, 0, Math.PI * 2, true);
      }
      ctx.fillStyle = 'rgba(60,120,200,0.13)';
      ctx.fill('evenodd');
      ctx.restore();
      if (w.troughDry > 0) {
        for (const d of w.dry)
          for (let dy = -w.troughDry; dy <= w.troughDry; dy++)
            for (let dx = -w.troughDry; dx <= w.troughDry; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > w.troughDry) continue;
              const x = d.x + dx;
              const y = d.y + dy;
              if (bandOf(x) !== w.rainToday || y < 1) continue;
              // v0.3.0: 点線を明るく太く（v2 では小さく見落とした）
              ctx.fillStyle = 'rgba(255,230,170,0.16)';
              ctx.fillRect(x * T + 1, y * T - camY + 1, T - 2, T - 2);
              ctx.strokeStyle = 'rgba(255,232,170,0.75)';
              ctx.lineWidth = 1.5;
              ctx.setLineDash([4, 3]);
              ctx.strokeRect(x * T + 2, y * T - camY + 2, T - 4, T - 4);
              ctx.setLineDash([]);
              ctx.lineWidth = 1;
            }
      }
      // 流れる筋
      ctx.strokeStyle = 'rgba(140,190,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < (x1 - x0 + 1) * 3; i++) {
        const sx = x0 * T + (i + 0.5) * (T / 3);
        const ph = ((now / 9 + i * 37) % (T * 2)) - T;
        for (let yy = top + ph; yy < h; yy += T * 2) {
          ctx.moveTo(sx, yy);
          ctx.lineTo(sx - 2, yy + 12);
        }
      }
      ctx.stroke();
    }
    if (w.rainTomorrow !== null && w.rainTomorrow !== w.rainToday) {
      const [x0, x1] = RAIN_BANDS[w.rainTomorrow];
      JU.glowFrame(ctx, x0 * T + 2, top + 2, (x1 - x0 + 1) * T - 4, VIEW_H * T - 4, '#8fc1ff', 0, true);
    }
    // 048: 確率つきの予報は、帯ごとの点線の枠の濃さを見込みに比例させ、見込みの強い方を脈打たせる
    if (w.oddsTomorrow) {
      for (const band of [0, 1]) {
        const p = w.oddsTomorrow[band];
        if (p <= 0) continue;
        const [x0, x1] = RAIN_BANDS[band];
        ctx.save();
        ctx.globalAlpha = 0.25 + 0.75 * p;
        ctx.fillStyle = `rgba(110,160,230,${(0.1 * p).toFixed(3)})`;
        ctx.fillRect(x0 * T + 2, top + 2, (x1 - x0 + 1) * T - 4, VIEW_H * T - 4);
        JU.glowFrame(ctx, x0 * T + 2, top + 2, (x1 - x0 + 1) * T - 4, VIEW_H * T - 4, '#8fc1ff', p > 0.5 ? 0.5 + 0.5 * Math.sin(now / 260) : 0, true);
        ctx.restore();
      }
    }
    // 雲（地上が見えている時は空に、地下では帯の上端に小さく）
    const cloud = (band: number, dashed: boolean, label: string) => {
      const [x0, x1] = RAIN_BANDS[band];
      const cx = ((x0 + x1 + 1) / 2) * T;
      const cy = Math.max(10, T * 0.35 - camY + (camY > T ? camY - T * 0.6 + 2 : 0)) + Math.sin(now / 700) * 1.5;
      ctx.save();
      ctx.globalAlpha = dashed ? 0.75 : 0.95;
      ctx.fillStyle = dashed ? 'rgba(200,220,255,0.25)' : '#9fb3c8';
      ctx.strokeStyle = dashed ? '#cfe2ff' : '#6d8199';
      if (dashed) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(cx - 14, cy + 2, 9, 0, Math.PI * 2);
      ctx.arc(cx, cy - 3, 12, 0, Math.PI * 2);
      ctx.arc(cx + 14, cy + 2, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(label, cx, cy + 4);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, cx, cy + 4);
      ctx.restore();
    };
    if (w.rainToday !== null) cloud(w.rainToday, false, `${BAND_NAMES[w.rainToday]}に雨`);
    if (w.rainTomorrow !== null && w.rainTomorrow !== w.rainToday) cloud(w.rainTomorrow, true, '明日');
    if (w.oddsTomorrow) for (const band of [0, 1]) this.oddsCloud(band, w.oddsTomorrow[band], w.rainToday === band, camY, now);
  }

  /** 048 v0.2.0: 盤面の上端に帯ごとの「樋n 次 壁k」の札（明かりの層の後に描いて、夜でも読める） */
  private drawBandTags(s: GameState): void {
    const ctx = this.ctx;
    const w = s.weather;
    if (w.wetFrom === 'trough' && w.mode > 0 && w.day + 1 < w.days) {
      ctx.save();
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      for (const band of [0, 1]) {
        const [x0, x1] = RAIN_BANDS[band];
        const cx = ((x0 + x1 + 1) / 2) * T;
        const n = w.troughsTodayBand[band];
        // 048 v0.3.0: 2帯目の値段が上がっている帯は「¥30」を橙で足す
        const dear = (w.troughCostNext?.[band] ?? w.troughCost) !== w.troughCost;
        const label = w.troughDecay > 0 ? `樋${n}  次 壁${w.troughWallsNext[band]}${dear ? `  ¥${w.troughCostNext[band]}` : ''}` : `今日の樋 ${n}`;
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = n > 0 ? 'rgba(30,70,130,0.88)' : 'rgba(25,28,36,0.78)';
        ctx.beginPath();
        ctx.roundRect(cx - tw / 2, 3, tw, 16, 5);
        ctx.fill();
        if (w.troughDecay > 0 && w.troughWallsNext[band] <= 0) {
          ctx.strokeStyle = '#ff9a6b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.fillStyle = (w.troughDecay > 0 && w.troughWallsNext[band] <= 0) || dear ? '#ffb38f' : '#e8f1ff';
        ctx.fillText(label, cx, 15);
      }
      ctx.restore();
    }
  }

  /** 048: 確率つきの予報の雲。見込みが高いほど雲が濃く大きく、下に落ちる筋が多い。横に「明日 70%」の札 */
  private oddsCloud(band: number, p: number, todayToo: boolean, camY: number, now: number): void {
    const ctx = this.ctx;
    const [x0, x1] = RAIN_BANDS[band];
    const cx = ((x0 + x1 + 1) / 2) * T + (todayToo ? T * 1.1 : 0);
    const cy = Math.max(10, T * 0.35 - camY + (camY > T ? camY - T * 0.6 + 2 : 0)) + 26 + Math.sin(now / 650 + band) * 1.5;
    const k = 0.7 + 0.5 * p;
    ctx.save();
    // 筋（見込み×8本）
    const n = Math.round(p * 8);
    ctx.strokeStyle = `rgba(150,195,255,${(0.35 + 0.5 * p).toFixed(2)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const sx = cx - 18 * k + (i + 0.5) * ((36 * k) / Math.max(1, n));
      const ph = (now / 14 + i * 23) % 14;
      ctx.moveTo(sx, cy + 8 + ph);
      ctx.lineTo(sx - 2, cy + 14 + ph);
    }
    ctx.stroke();
    // 雲（灰の濃さ＝見込み）
    const g = Math.round(225 - 120 * p);
    ctx.globalAlpha = 0.55 + 0.4 * p;
    ctx.fillStyle = `rgb(${g},${g + 12},${g + 30})`;
    ctx.strokeStyle = '#dbe8ff';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(cx - 12 * k, cy + 2, 8 * k, 0, Math.PI * 2);
    ctx.arc(cx, cy - 3, 11 * k, 0, Math.PI * 2);
    ctx.arc(cx + 12 * k, cy + 2, 8 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    // % の札
    const label = `明日${pct(p)}`;
    ctx.font = 'bold 12px sans-serif';
    const tw = ctx.measureText(label).width + 10;
    const tx = cx - tw / 2;
    const ty = cy + 12 * k;
    ctx.fillStyle = p >= 0.7 ? 'rgba(40,110,210,0.92)' : p >= 0.5 ? 'rgba(60,90,140,0.9)' : 'rgba(50,55,70,0.88)';
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, 16, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, ty + 12);
    ctx.restore();
  }

  private emitRain(s: GameState, camY: number, dt: number): void {
    const w = s.weather;
    if (w.rainToday === null) return;
    const [x0, x1] = RAIN_BANDS[w.rainToday];
    const n = Math.round(dt * 70);
    for (let i = 0; i < n; i++) {
      const x = (x0 + JU.fxRand() * (x1 - x0 + 1)) * T;
      const y = camY + Math.max(T - camY, 0) + JU.fxRand() * 20 - 10;
      this.parts.emit(x, y, { count: 1, colors: ['#9cc8ff', '#cfe4ff'], speed: [380, 460], angle: Math.PI / 2 + 0.08, spread: 0.03, life: [0.5, 1.2], size: [5, 8], gravity: 0, drag: 0, shape: 'drop' });
    }
  }

  private drawScaffold(x: number, y: number): void {
    const ctx = this.ctx;
    SP.drawProp(ctx, x + 2, y + 2, T - 4, T - 4);
    ctx.fillStyle = '#b8863b';
    ctx.fillRect(x + 1, y + T - 8, T - 2, 5);
  }

  /** 046: 樋（木の溝と、水を受ける桶）。明日の雨の帯に当たるなら水色に光り、外れなら灰色 */
  private drawTrough(s: GameState, x: number, y: number, day: number, now: number, tx: number, ty: number): void {
    const ctx = this.ctx;
    const w = s.weather;
    const fresh = day === w.day; // 今日据えた＝明日の雨に効く
    const hit = fresh && w.rainTomorrow !== null && bandOf(Math.round(x / T)) === w.rainTomorrow;
    // 048: 確率つきの予報では、今日据えた樋の水の色を見込みで（高いほど青く）。上に小さく%を出す
    const odds = fresh && w.oddsTomorrow ? w.oddsTomorrow[bandOf(Math.round(x / T))] ?? 0 : null;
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
    ctx.fillStyle = hit ? '#6fb6ff' : odds !== null ? `rgb(${Math.round(150 - 110 * odds)},${Math.round(170 + 12 * odds)},${Math.round(190 + 65 * odds)})` : fresh ? '#8fa6bd' : '#555';
    ctx.fillRect(x + 8, y + T * 0.55 + 4, T - 16, 4);
    if (odds !== null) {
      // 048 v0.2.0: 同じ帯の何本目か＝当たった時の壁の数（水を分け合う）。%の横に「壁3」
      const same = s.map.troughs.filter((t) => t.day === w.day && bandOf(t.x) === bandOf(tx));
      const k = same.findIndex((t) => t.x === tx && t.y === ty);
      const walls = w.troughDecay > 0 && k >= 0 ? Math.max(0, Math.floor(w.wetPerTunnel - k * w.troughDecay + 1e-9)) : null;
      const label = walls !== null ? `${pct(odds)} 壁${walls}` : pct(odds);
      ctx.save();
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(label, x + T / 2, y + 10);
      ctx.fillStyle = odds >= 0.7 ? '#8fd0ff' : '#cfd8e6';
      ctx.fillText(label, x + T / 2, y + 10);
      // 壁の数だけ小さな水滴（桶の縁）
      if (walls !== null) for (let i = 0; i < walls; i++) {
        ctx.fillStyle = '#6fb6ff';
        ctx.beginPath();
        ctx.arc(x + T / 2 - (walls - 1) * 4 + i * 8, y + T * 0.55 - 3, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (hit) JU.glowFrame(ctx, x + 2, y + 2, T - 4, T - 4, '#6fb6ff', 0.5 + 0.5 * Math.sin(now / 200), true);
  }

  private drawCrack(d: { x: number; y: number; remaining: number; total: number }, camY: number): void {
    const ctx = this.ctx;
    const k = 1 - d.remaining / d.total;
    const x = d.x * T;
    const y = d.y * T - camY;
    ctx.strokeStyle = `rgba(0,0,0,${0.35 + 0.5 * k})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const n = 1 + Math.floor(k * 4);
    for (let i = 0; i < n; i++) {
      const a = SP.hash01(d.x, d.y, i) * Math.PI * 2;
      ctx.moveTo(x + T / 2, y + T / 2);
      ctx.lineTo(x + T / 2 + Math.cos(a) * T * 0.45 * (0.5 + k * 0.5), y + T / 2 + Math.sin(a) * T * 0.45 * (0.5 + k * 0.5));
    }
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x + 3, y + T - 6, T - 6, 4);
    ctx.fillStyle = '#f1c40f';
    ctx.fillRect(x + 3, y + T - 6, (T - 6) * k, 4);
  }

  private drawPlayerAt(s: GameState, pp: { x: number; y: number; walk: number; moving: boolean; face: number }, camY: number, now: number): void {
    const ctx = this.ctx;
    const p = s.player;
    const cx = (pp.x + 0.5) * T;
    const foot = (pp.y + 1) * T - camY - 2;
    const inRain = s.weather.rainToday !== null && p.y >= 1 && bandOf(p.x) === s.weather.rainToday && !isDry(s, p.x, p.y);
    if (pp.moving && inRain) this.steps.step(pp.x, pp.y, now);
    // 046 v0.2.0: 雨の中でも自分が見えるように、足元に明るい輪とランプの光の円を先に描く
    let face = pp.face;
    let swing = 0;
    if (p.digging) {
      face = p.digging.x > p.x ? 1 : p.digging.x < p.x ? -1 : face;
      // 泥の中は振りが重い（周期を伸ばす）
      const mud = s.weather.rainToday !== null && bandOf(p.digging.x) === s.weather.rainToday;
      const period = mud ? 520 : 320;
      swing = ((now - this.swingAt) % period) / period;
    }
    SP.drawShadow(ctx, cx, foot, T * 0.5);
    const hurt = this.flash.level('p', now, 160);
    SP.drawPlayer(ctx, cx, foot - T * 0.46, T * 0.95, {
      face,
      tool: 'pick',
      lamp: true,
      body: p.hasCore ? '#b04aa8' : '#2f7fd1',
      walk: pp.moving ? pp.walk : 0,
      swing,
      flash: hurt,
      squash: p.digging && swing > 0.45 && swing < 0.6 ? -0.08 : 0,
      idle: !pp.moving && !p.digging ? now : undefined,
      glow: inRain ? 'rgba(255,236,170,0.28)' : null,
    });
    // 046 v0.2.0: 雨の中は頭の上に黄色い印（自分はここ）
    if (inRain) JU.hereMarker(ctx, cx, foot, T, now);
    // 頭上のHPと積荷
    const hpRatio = Math.max(0, p.hp) / p.maxHp;
    const bx = cx - T / 2;
    const by = foot - T - 8;
    ctx.fillStyle = 'rgba(40,0,0,0.85)';
    ctx.fillRect(bx, by, T, 4);
    ctx.fillStyle = hpRatio > 0.5 ? '#4caf6a' : hpRatio > 0.25 ? '#e0c33d' : '#e05a3d';
    ctx.fillRect(bx, by, T * hpRatio, 4);
    if (p.y > 0 && p.caveInDamage > 0) {
      const dmgW = Math.min(hpRatio, p.caveInDamage / p.maxHp) * T;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(bx + T * hpRatio - dmgW, by, dmgW, 4);
    }
    if (p.y > 0) this.tag(`${p.cargoUnits}/${p.maxCapacity}`, Math.min(cx + T / 2 + 1, this.shaftW - 30), foot - T + 8, p.cargoUnits >= p.maxCapacity ? '#ffb070' : '#ffffff');
    // 048 v0.3.0: 据えられる所では頭の上に「次の樋 壁k×見込み＝期待値 ¥値段」（据える判断の材料を盤面に。期待値が大きいほど青く）
    if (p.y > 0 && !p.digging) {
      const nt = nextTroughNote(s);
      if (nt) {
        const ctx2 = this.ctx;
        ctx2.font = 'bold 10px sans-serif';
        const tw = ctx2.measureText(nt.text).width;
        const tx = Math.max(2, Math.min(cx - tw / 2, this.shaftW - tw - 2));
        this.tag(nt.text, tx, foot - T - 13, nt.ev >= 1.5 ? '#6fb6ff' : nt.ev >= 0.8 ? '#cfe2ff' : '#a8a8a8');
      }
    }
  }

  // ───────────── 出来事の手応え（前の tick と比べる） ─────────────
  private events(a: GameState, b: GameState, now: number): void {
    if (b.tick < a.tick || b.tick - a.tick > 50) return; // リセット・早送り
    const pa = a.player;
    const pb = b.player;
    // 掘った: 壁→床
    for (let i = WIDTH; i < b.map.tiles.length; i++) {
      const ta = a.map.tiles[i];
      const tb = b.map.tiles[i];
      if (ta === tb) continue;
      const x = i % WIDTH;
      const y = Math.floor(i / WIDTH);
      const wx = (x + 0.5) * T;
      const wy = (y + 0.5) * T;
      if (tb === TILE.FLOOR && ta !== TILE.FLOOR) {
        const cols = DEBRIS[ta] ?? ['#888'];
        const wet = ta === TILE.WET;
        this.parts.emit(wx, wy, { count: wet ? 16 : 10, colors: cols, speed: [60, 190], angle: -Math.PI / 2, spread: 1.4, life: [0.35, 0.8], size: [2, 5], gravity: 600, floor: (y + 1) * T - 2 });
        this.parts.emit(wx, wy + T * 0.3, { count: 4, colors: ['rgba(140,120,100,0.5)'], speed: [10, 40], life: [0.5, 1], size: [6, 12], gravity: -20, shape: 'smoke' });
        if (wet) this.parts.emit(wx, wy, { count: 10, colors: ['#9cc8ff', '#ffffff'], speed: [80, 220], angle: -Math.PI / 2, spread: 1.1, life: [0.4, 0.8], size: [3, 5], gravity: 500, shape: 'drop' });
        if (GEM[ta] || ta === TILE.RIFT || wet) this.parts.emit(wx, wy, { count: 8, colors: ['#ffffff', GEM[ta] ?? '#fff27a'], speed: [40, 120], life: [0.3, 0.6], size: [2, 3], gravity: 0, shape: 'spark' });
        this.shake.add(ta === TILE.ROCK || isGem(ta) ? 0.05 : 0.03);
        this.swingAt = now - 160;
      } else if (tb === TILE.RIFT) {
        this.parts.emit(wx, wy, { count: 12, colors: ['#fff27a', '#e05ad8'], speed: [40, 140], life: [0.3, 0.7], size: [2, 4], gravity: 0, shape: 'spark' });
      } else if (tb === TILE.WET) {
        this.parts.emit(wx, wy, { count: 14, colors: ['#9cc8ff', '#4aa3ff'], speed: [30, 90], life: [0.5, 1.0], size: [4, 8], gravity: 0, shape: 'ring' });
      } else if (ta === TILE.WET) {
        this.parts.emit(wx, wy, { count: 6, colors: ['rgba(150,150,150,0.6)'], speed: [10, 30], life: [0.5, 0.9], size: [6, 10], gravity: -20, shape: 'smoke' });
      }
    }
    if (pb.digging && (!pa.digging || pa.digging.x !== pb.digging.x || pa.digging.y !== pb.digging.y)) this.swingAt = now;
    // 積荷が増えた: +¥
    if (pb.cargoUnits > pa.cargoUnits && pb.cargoValue > pa.cargoValue) {
      const v = pb.cargoValue - pa.cargoValue;
      const wet = b.metrics.wetMined > a.metrics.wetMined;
      this.floats.add((pb.x + 0.5) * T, pb.y * T, wet ? `濡れた鉱脈 +¥${v}` : `+¥${v}`, wet ? '#8fc1ff' : '#ffe27a', wet ? 15 : 13, 1.0);
    }
    // 換金
    if (b.metrics.moneyEarned > a.metrics.moneyEarned && pb.cargoUnits === 0 && pa.cargoUnits > 0) {
      const v = b.metrics.moneyEarned - a.metrics.moneyEarned;
      this.floats.add((pb.x + 0.5) * T, pb.y * T - 6, `+¥${v}`, '#ffd84a', 20, 1.4);
      this.parts.emit((pb.x + 0.5) * T, pb.y * T + T * 0.3, { count: Math.min(30, 6 + Math.round(v / 40)), colors: ['#ffd84a', '#fff3a0', '#e0a020'], speed: [90, 240], angle: -Math.PI / 2, spread: 0.9, life: [0.6, 1.1], size: [3, 5], gravity: 700, shape: 'circle', floor: (pb.y + 1) * T });
    }
    // v0.3.0: 送り籠を下ろした（雨の中なら揺れの増えを見せる）
    if (b.metrics.basketsSent > a.metrics.basketsSent) {
      const rain = b.metrics.basketsInRain > a.metrics.basketsInRain;
      const dt = Math.round(b.metrics.basketTremor - a.metrics.basketTremor);
      this.floats.add((pb.x + 0.5) * T, pb.y * T + T * 0.9, rain ? `雨の籠 揺れ+${dt}` : `籠 揺れ+${dt}`, rain ? '#ff9a5a' : '#d8c8a8', rain ? 15 : 12, 1.3);
      this.parts.emit((pb.x + 0.5) * T, pb.y * T, { count: 10, colors: ['#8b5a2b', '#c08a50'], speed: [40, 120], angle: -Math.PI / 2, spread: 0.6, life: [0.4, 0.8], size: [2, 4], gravity: 300 });
      if (rain) {
        this.shake.add(0.2);
        this.parts.emit((pb.x + 0.5) * T, (pb.y + 0.9) * T, { count: 14, colors: ['#6b4a2e', '#4a3420', '#8fc1ff'], speed: [40, 140], angle: -Math.PI / 2, spread: 1.3, life: [0.4, 0.8], size: [3, 6], gravity: 600, shape: 'drop', floor: (pb.y + 1) * T });
      } else this.shake.add(0.06);
    }
    // 落盤
    if (b.lastCaveIn && (!a.lastCaveIn || a.lastCaveIn.tick !== b.lastCaveIn.tick)) {
      this.shake.add(0.75);
      this.flash.hit('p', now, 160);
      this.hurtAt = now;
      this.floats.add((pb.x + 0.5) * T, pb.y * T - 4, `-${b.lastCaveIn.damage}`, '#ff6b6b', 18, 1.1);
      for (let k = 0; k < 4; k++) this.parts.emit((pb.x - 1 + k) * T, (pb.y - 1) * T, { count: 6, colors: ['#7a5534', '#6a6a6a', '#9a9a9a'], speed: [20, 80], angle: Math.PI / 2, spread: 0.5, life: [0.6, 1.1], size: [3, 7], gravity: 700, floor: (pb.y + 1) * T });
    }
    // 樋を据えた
    if (b.metrics.troughsPlaced > a.metrics.troughsPlaced) {
      const w = b.weather;
      const sure = !w.forecastHidden && w.rainTomorrow !== null && bandOf(pb.x) === w.rainTomorrow;
      const odds = w.oddsTomorrow ? w.oddsTomorrow[bandOf(pb.x)] ?? 0 : null;
      const wallsNote = w.troughDecay > 0 ? ` 壁${a.weather.troughWallsNext[bandOf(pb.x)] ?? 0}` : '';
      this.floats.add((pb.x + 0.5) * T, pb.y * T, `樋 −¥${b.metrics.troughSpend - a.metrics.troughSpend || w.troughCost}${wallsNote}${sure ? '  明日 当たる' : odds !== null ? `  ${BAND_NAMES[bandOf(pb.x)]}${pct(odds)}（${troughCountText(b)}）` : ''}`, sure || (odds ?? 0) >= 0.7 ? '#6fb6ff' : '#cfe2ff', 15, 1.2);
      // 打ち込む振り（2回目のカーン）と木の粒・桶の水の輪
      this.swingAt = now - 160;
      this.parts.emit((pb.x + 0.5) * T, (pb.y + 0.8) * T, { count: 22, colors: ['#8b5a2b', '#c08a50', '#5e3a1a'], speed: [60, 200], angle: -Math.PI / 2, spread: 1.4, life: [0.35, 0.8], size: [2, 5], gravity: 700, floor: (pb.y + 1) * T - 2 });
      this.parts.emit((pb.x + 0.5) * T, (pb.y + 0.75) * T, { count: 8, colors: ['#fff6d0', '#ffd84a'], speed: [60, 160], life: [0.15, 0.35], size: [2, 3], gravity: 0, shape: 'spark' });
      if (sure) this.parts.emit((pb.x + 0.5) * T, (pb.y + 0.7) * T, { count: 6, colors: ['#9cc8ff', '#4aa3ff'], speed: [20, 60], life: [0.6, 1.0], size: [6, 12], gravity: 0, shape: 'ring' });
      this.shake.add(0.14);
    }
    // 日の区切り
    if (b.weather.day !== a.weather.day) {
      const w = b.weather;
      const hit = b.metrics.troughsHit - a.metrics.troughsHit;
      const made = b.metrics.wetSpawned - a.metrics.wetSpawned;
      // 048: 昨日の確率つきの予報が当たったか（見込みの強い方に降ったか）
      const yo = a.weather.oddsTomorrow;
      const oddsNote = yo && w.rainToday !== null ? (yo[w.rainToday] > 0.5 ? `（予報どおり ${pct(yo[w.rainToday])}）` : yo[w.rainToday] < 0.5 ? `（予報はずれ ${pct(yo[w.rainToday])}の方）` : '（五分五分）') : '';
      this.banner = {
        text: `${w.day + 1}日目`,
        sub:
          w.rainToday !== null
            ? `${BAND_NAMES[w.rainToday]}に雨が降り出した${oddsNote}${made > 0 ? `  濡れた鉱脈 ${made}個${hit > 0 ? `（樋${hit}つが当たった）` : ''}` : w.wetFrom === 'trough' ? '  樋は無し' : ''}`
            : '晴れ',
        color: w.rainToday !== null ? '#8fc1ff' : '#ffe9a8',
        at: now,
      };
      if (w.rainToday !== null) this.shake.add(0.15);
      // 048 v0.2.0: 外れた樋の空振り（昨日据えて今日の雨が来なかった帯の樋から、乾いた灰色の粒がしぼむ）
      for (const t of a.map.troughs) {
        if (t.day !== a.weather.day || (w.rainToday !== null && bandOf(t.x) === w.rainToday)) continue;
        this.parts.emit((t.x + 0.5) * T, (t.y + 0.6) * T, { count: 10, colors: ['#8a8a8a', '#b5aa99', '#6d655a'], speed: [10, 50], angle: -Math.PI / 2, spread: 1.0, life: [0.6, 1.1], size: [3, 6], gravity: 60, shape: 'smoke' });
        this.floats.add((t.x + 0.5) * T, t.y * T, '空振り', '#a8a8a8', 12, 1.0);
      }
      // 046 v0.2.0: 当たった樋から水があふれる（輪と水しぶき）
      // 048 v0.3.0: 水しぶきの大きさはその樋の壁の数（壁3は大きく高く、壁1は小さく）。昨日その帯に据えた順で k 本目→壁
      const yest = a.map.troughs.filter((t) => t.day === a.weather.day);
      for (const d of w.dry) {
        const band = bandOf(d.x);
        const k = yest.filter((t) => bandOf(t.x) === band).findIndex((t) => t.x === d.x && t.y === d.y);
        const walls = k < 0 ? w.wetPerTunnel : Math.max(0, Math.floor(w.wetPerTunnel - k * w.troughDecay + 1e-9));
        const z = 0.4 + 0.3 * walls;
        this.parts.emit((d.x + 0.5) * T, (d.y + 0.6) * T, { count: Math.round(8 + 6 * walls), colors: ['#9cc8ff', '#ffffff', '#4aa3ff'], speed: [60 * z, 200 * z], angle: -Math.PI / 2, spread: 1.2, life: [0.5, 0.9], size: [3, 6], gravity: 520, shape: 'drop' });
        this.parts.emit((d.x + 0.5) * T, (d.y + 0.6) * T, { count: 2 + walls, colors: ['#9cc8ff'], speed: [15 * z, 45 * z], life: [0.8, 1.2], size: [6 * z, 12 * z], gravity: 0, shape: 'ring' });
        if (walls > 0) this.floats.add((d.x + 0.5) * T, d.y * T, `壁${walls}`, walls >= 3 ? '#6fb6ff' : '#cfe2ff', 10 + 2 * walls, 1.0);
      }
      if (w.dry.length > 0) this.shake.add(Math.min(0.3, 0.04 * w.dry.length));
    } else if (a.weather.dayTicksLeft > 60 && b.weather.dayTicksLeft <= 60 && b.weather.day + 1 < b.weather.days && b.weather.mode > 0) {
      // 046 v0.2.0: 日暮れ（残り6秒）。明日の樋の最後の機会
      const w = b.weather;
      const left = w.troughMax - w.troughsToday;
      const tm = forecastText(b);
      this.banner = {
        text: '日が暮れる',
        sub: w.oddsTomorrow
          ? `${tm}  据えた樋 西${w.troughsTodayBand[0]}・東${w.troughsTodayBand[1]}（残り6秒）`
          : `${tm}${w.wetFrom === 'trough' && left > 0 && (w.forecastHidden || w.rainTomorrow !== null) ? `  樋はあと${left}つ（残り6秒）` : ''}`,
        color: '#ffb070',
        at: now,
      };
    }
    if (b.metrics.clearedTick !== null && a.metrics.clearedTick === null) {
      this.banner = { text: '核石を持ち帰った！', sub: `+${1000}点  まだ ${b.weather.days - b.weather.day}日 掘れる`, color: '#f5a0ef', at: now };
      this.shake.add(0.4);
    }
    // 地上に出た・潜った
    if (pa.y > 0 && pb.y === 0) this.parts.emit((pb.x + 0.5) * T, T * 0.8, { count: 8, colors: ['rgba(200,200,200,0.5)'], speed: [10, 50], life: [0.4, 0.8], size: [6, 10], gravity: -10, shape: 'smoke' });
  }

  private drawBanner(now: number): void {
    const b = this.banner;
    if (!b) return;
    const k = (now - b.at) / 2200;
    if (k >= 1) {
      this.banner = null;
      return;
    }
    const ctx = this.ctx;
    const pop = JU.easeOutBack(Math.min(1, k / 0.15));
    const alpha = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
    const y = T * 4;
    ctx.save();
    ctx.globalAlpha = alpha;
    // 048 v0.2.0: 副題が盤面の幅に入らない時は「  」の区切りで折り返す（v1 は両端が切れていた）
    ctx.font = 'bold 12px sans-serif';
    const lines: string[] = [];
    for (const seg of b.sub.split('  ').filter((x) => x)) {
      const last = lines.length ? `${lines[lines.length - 1]}  ${seg}` : seg;
      if (lines.length && ctx.measureText(last).width <= this.shaftW - 12) lines[lines.length - 1] = last;
      else lines.push(seg);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, y - 30, this.shaftW, 44 + 15 * Math.max(1, lines.length));
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(26 * (0.6 + 0.4 * pop))}px sans-serif`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    ctx.strokeText(b.text, this.shaftW / 2, y);
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, this.shaftW / 2, y);
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#fff';
    lines.forEach((ln, i) => this.fitCenter(ln, this.shaftW / 2, y + 20 + i * 15, this.shaftW - 8));
    ctx.restore();
  }

  private drawCaveInText(s: GameState): void {
    const since = s.lastCaveIn ? s.tick - s.lastCaveIn.tick : 999;
    if (since >= 25 || !s.lastCaveIn) return;
    const ctx = this.ctx;
    const c = s.lastCaveIn;
    ctx.font = 'bold 13px sans-serif';
    const msg = c.rescued ? '落盤！ 力尽きて引き上げられた（積荷全損・救助費）' : `落盤！ HP-${c.damage}${c.spilledUnits > 0 ? ` 積荷${c.spilledUnits}個(¥${c.spilledValue})落とした` : ''}`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(msg, 6, VIEW_H * T - 10);
    ctx.fillStyle = '#ffdddd';
    ctx.fillText(msg, 6, VIEW_H * T - 10);
    if (c.packedLost > 0) {
      ctx.strokeText(`固めた坑道が${c.packedLost}マス崩れた`, 6, VIEW_H * T - 27);
      ctx.fillText(`固めた坑道が${c.packedLost}マス崩れた`, 6, VIEW_H * T - 27);
    }
  }

  // ───────────── HUD ─────────────
  private drawHud(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    const hudY = VIEW_H * T;
    ctx.fillStyle = '#121318';
    ctx.fillRect(0, hudY, this.W, HUD_PX);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#ffe27a';
    ctx.fillText(`¥${p.money}`, 6, hudY + 17);
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`積荷 ¥${p.cargoValue}  深さ ${p.y}/${DEPTH - 1}（最深 ${s.metrics.maxDepth}）  ドリル${p.drillPower}  点 ${s.metrics.score}`, 70, hudY + 17);
    const baskets = '■'.repeat(p.basketsLeft) + '□'.repeat(Math.max(0, p.basketsMax - p.basketsLeft));
    const scaf = s.map.scaffolds.length + p.scaffoldsHeld > 0 ? `  足場 ${s.map.scaffolds.map((sc) => sc.y).join('/') || '-'}${p.scaffoldsHeld > 0 ? `（手持ち${p.scaffoldsHeld}・P）` : ''}` : '';
    ctx.fillStyle = '#cfd6e0';
    this.fit(`送り籠 ${p.basketsMax > 0 ? baskets : 'なし'}${scaf}  救助 ${s.metrics.rescues}回  濡れた鉱脈 ${s.metrics.wetMined}個(¥${s.metrics.wetValueBanked})  ${p.hasCore ? '核石を持って地上へ！' : s.metrics.clearedTick !== null ? '核石 済(+1000)' : '核石: 深さ120'}`, 6, hudY + 37, this.W - 12);
    // 048 v0.2.0: ☂ は2行に分けて大きな字で（v1 は1行に縮めて読めなかった）
    const [wl1, wl2] = weatherLines(s);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = s.weather.rainToday !== null ? '#8fc1ff' : '#cfe2ff';
    this.fit(wl1, 6, hudY + 60, this.W - 12);
    ctx.fillStyle = '#e8f1ff';
    this.fit(wl2, 6, hudY + 84, this.W - 12);
    // 1日の進み（細い帯）
    const k = 1 - s.weather.dayTicksLeft / DAY_TICKS;
    ctx.fillStyle = '#2a2d38';
    ctx.fillRect(0, hudY + HUD_PX - 4, this.W, 4);
    ctx.fillStyle = k > 0.82 ? '#d08a52' : '#5d8fc4';
    ctx.fillRect(0, hudY + HUD_PX - 4, this.W * k, 4);
  }

  /** 048 v0.2.0: 中央寄せで、幅に入らなければ横に縮める */
  private fitCenter(text: string, cx: number, y: number, maxW: number): void {
    const ctx = this.ctx;
    const w = ctx.measureText(text).width;
    if (w <= maxW) {
      ctx.fillText(text, cx, y);
      return;
    }
    ctx.save();
    ctx.translate(cx, y);
    ctx.scale(maxW / w, 1);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  private fit(text: string, x: number, y: number, maxW: number): void {
    const ctx = this.ctx;
    const w = ctx.measureText(text).width;
    if (w <= maxW) {
      ctx.fillText(text, x, y);
      return;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(maxW / w, 1);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  private drawLegendPanel(s: GameState): void {
    const ctx = this.ctx;
    const gx = this.shaftW + 6;
    const y0 = VIEW_H * T - 132;
    ctx.fillStyle = 'rgba(20,22,30,0.95)';
    ctx.fillRect(this.shaftW, y0 - 6, GAUGE_W, 138);
    const items: SP.LegendItem[] = [
      { label: '自分', draw: (c, x, y, sz) => SP.drawPlayer(c, x + sz / 2, y + sz / 2, sz, { tool: 'pick', lamp: true }) },
      { label: '土', draw: (c, x, y, sz) => SP.tileDirt(c, x, y, sz, 1, 1) },
      { label: '岩', draw: (c, x, y, sz) => SP.tileRock(c, x, y, sz, 2, 1) },
      { label: '銅', draw: (c, x, y, sz) => SP.tileOre(c, x, y, sz, 1, 2, GEM[TILE.ORE_COPPER]) },
      { label: '鉄', draw: (c, x, y, sz) => SP.tileOre(c, x, y, sz, 2, 2, GEM[TILE.ORE_IRON]) },
      { label: '金', draw: (c, x, y, sz) => SP.tileOre(c, x, y, sz, 3, 2, GEM[TILE.ORE_GOLD]) },
      { label: '水晶', draw: (c, x, y, sz) => SP.tileOre(c, x, y, sz, 4, 2, GEM[TILE.ORE_CRYSTAL]) },
      { label: '割れ目', draw: (c, x, y, sz) => SP.tileRift(c, x, y, sz, 0) },
      {
        label: '濡れた鉱脈',
        draw: (c, x, y, sz) => {
          SP.tileRock(c, x, y, sz, 3, 3, '#3b4f66');
          c.strokeStyle = '#4aa3ff';
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(x + 2, y + sz * 0.35);
          c.lineTo(x + sz - 2, y + sz * 0.6);
          c.stroke();
          c.lineWidth = 1;
        },
      },
      {
        label: '樋',
        draw: (c, x, y, sz) => {
          c.fillStyle = '#8b5a2b';
          c.fillRect(x + 2, y + sz * 0.5, sz - 4, sz * 0.4);
          c.fillStyle = '#6fb6ff';
          c.fillRect(x + 4, y + sz * 0.55, sz - 8, 2);
        },
      },
      {
        label: '泥にならない床',
        draw: (c, x, y, sz) => {
          c.fillStyle = 'rgba(60,120,200,0.35)';
          c.fillRect(x, y, sz, sz);
          c.fillStyle = 'rgba(255,230,170,0.3)';
          c.fillRect(x + 1, y + 1, sz - 2, sz - 2);
          c.strokeStyle = 'rgba(255,232,170,0.9)';
          c.lineWidth = 1.5;
          c.setLineDash([3, 2]);
          c.strokeRect(x + 1.5, y + 1.5, sz - 3, sz - 3);
          c.setLineDash([]);
          c.lineWidth = 1;
        },
      },
      { label: '足場', draw: (c, x, y, sz) => SP.drawProp(c, x + 1, y + 1, sz - 2, sz - 2) },
      {
        label: '雨/予報%',
        draw: (c, x, y, sz) => {
          c.fillStyle = 'rgba(60,120,200,0.5)';
          c.fillRect(x, y, sz / 2, sz);
          c.strokeStyle = '#8fc1ff';
          c.setLineDash([2, 2]);
          c.strokeRect(x + sz / 2 + 0.5, y + 0.5, sz / 2 - 1, sz - 1);
          c.setLineDash([]);
        },
      },
    ];
    void s;
    SP.drawLegend(ctx, gx, y0, 15, items, GAUGE_W - 10);
  }

  /** 揺れゲージ（035 と同じ1本）。今の値・帰着時の見積もり・ボーナス・落盤率 */
  private drawGauge(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    ctx.fillStyle = '#0e0f14';
    ctx.fillRect(this.shaftW, 0, GAUGE_W, VIEW_H * T);
    const gx = this.shaftW + 14;
    const gy = 34;
    const gh = VIEW_H * T - 220;
    const gw = 22;
    const toY = (t: number) => gy + gh - (Math.min(t, TREMOR_CAP) / TREMOR_CAP) * gh;
    ctx.fillStyle = '#ddd';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('揺れ', gx, 15);
    ctx.font = '10px sans-serif';
    ctx.fillStyle = p.hasCore ? '#e05ad8' : '#999';
    const perSec = Math.round((1 - Math.pow(1 - p.riftChance, 10)) * 100);
    this.fit(
      p.hasCore ? `核石で揺れ×${CORE_TREMOR_MULT}` : p.overLine ? (p.riftChance > 0 ? `割れ目 ${perSec}%/秒 ¥${p.riftValueHere}` : '割れ目: 背負子が満杯') : `注意線${p.riftLine}の上で割れ目`,
      gx + 30,
      15,
      GAUGE_W - 50,
    );
    if (!p.hasCore && p.riftRelief > 0 && p.y > 0) ctx.fillText(`割れ目を掘ると揺れ-${p.riftRelief}`, gx + 30, 27);
    for (let t = 0; t < TREMOR_CAP; t += 5) {
      ctx.fillStyle = tremorColor(t);
      ctx.globalAlpha = 0.25;
      ctx.fillRect(gx, toY(t + 5), gw, toY(t) - toY(t + 5));
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = tremorColor(p.tremor);
    ctx.fillRect(gx, toY(p.tremor), gw, gy + gh - toY(p.tremor));
    ctx.strokeStyle = '#888';
    ctx.strokeRect(gx + 0.5, gy + 0.5, gw, gh);
    ctx.font = '10px sans-serif';
    for (const t of [20, 50, 80, 100, 130]) {
      const yy = toY(t);
      ctx.fillStyle = '#666';
      ctx.fillRect(gx + gw, yy, 4, 1);
      const chance = Math.round(caveInChanceOver(t, 100) * 100);
      const bonus = Math.round((Math.min(t, TREMOR_BONUS_FULL_AT) / TREMOR_BONUS_FULL_AT) * 60);
      ctx.fillStyle = '#999';
      ctx.fillText(`${t} +${bonus}% 落盤${chance}%`, gx + gw + 6, yy + 3);
    }
    ctx.strokeStyle = '#fff27a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(gx, toY(p.riftLine));
    ctx.lineTo(gx + gw, toY(p.riftLine));
    ctx.stroke();
    ctx.lineWidth = 1;
    const labels: { text: string; color: string; font: string; y: number }[] = [];
    const dashLine = (yy: number, color: string, dash: number) => {
      ctx.strokeStyle = color;
      ctx.setLineDash([dash, dash]);
      ctx.beginPath();
      ctx.moveTo(gx - 6, yy);
      ctx.lineTo(gx + gw + 2, yy);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (p.packSteps > 0 && p.packCap > 0) {
      const yc = toY(p.packCap);
      dashLine(yc, '#9fc3e8', 4);
      labels.push({ text: `固め${p.packCap}`, color: '#9fc3e8', font: '10px sans-serif', y: yc - 3 });
    }
    if (p.estReturnTremor !== null) {
      const yy = toY(p.tremor + p.estReturnTremor);
      dashLine(yy, '#fff', 3);
      labels.push({ text: '帰着', color: '#fff', font: '10px sans-serif', y: yy - 3 });
    }
    if (p.estScaffoldTremor !== null && !p.onScaffold && (p.estReturnTremor === null || p.estScaffoldTremor < p.estReturnTremor - 0.5)) {
      const yy2 = toY(p.tremor + p.estScaffoldTremor);
      dashLine(yy2, '#d9a441', 2);
      labels.push({ text: '足場', color: '#d9a441', font: '10px sans-serif', y: yy2 + 11 });
    }
    labels.push({ text: `${Math.round(p.tremor)}`, color: '#fff', font: 'bold 11px sans-serif', y: Math.max(gy + 10, toY(p.tremor) - 3) });
    labels.sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + 11);
    for (let i = labels.length - 1; i >= 0; i--) labels[i].y = Math.min(labels[i].y, i === labels.length - 1 ? gy + gh - 2 : labels[i + 1].y - 11);
    for (const l of labels) {
      ctx.font = l.font;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0b0b0b';
      ctx.strokeText(l.text, gx - 10, l.y);
      ctx.lineWidth = 1;
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, gx - 10, l.y);
    }
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`売値+${Math.round(p.tremorBonus * 100)}%`, gx, gy + gh + 15);
    const inRain = s.weather.rainToday !== null && p.y >= 1 && bandOf(p.x) === s.weather.rainToday;
    if (p.sendRainTremor > 0 && p.basketsLeft > 0 && p.cargoUnits > 0) {
      // v0.3.0: 雨の中で籠を下ろすと重い。晴れの床（真ん中の縦坑・樋のまわり）で下ろせば普通
      ctx.fillStyle = '#ffb36b';
      this.fit(`雨の中の籠 揺れ+${p.sendRainTremor} → 晴れの床で`, gx, gy + gh + 29, GAUGE_W - 20);
    } else if (inRain && p.sendRainTremor > 0) {
      ctx.fillStyle = '#8fc1ff';
      ctx.fillText(`雨の泥: 遅い・走れない`, gx, gy + gh + 29);
    } else if (inRain) {
      ctx.fillStyle = '#ffe8aa';
      ctx.fillText(`樋のまわり: 泥にならない`, gx, gy + gh + 29);
    } else if (p.onPacked && !p.digging) {
      const offc = p.packCap > 0 && p.tremor >= p.packCap;
      ctx.fillStyle = offc ? '#8a8a8a' : '#9fc3e8';
      ctx.fillText(offc ? `固め効かず(${p.packCap}↑)` : `固め 揺れ×${p.packRate} 走れる`, gx, gy + gh + 29);
    } else if (p.onScaffold && !p.digging) {
      ctx.fillStyle = '#d9a441';
      ctx.fillText(`足場で休憩 揺れ-${SCAFFOLD_RELIEF}/t`, gx, gy + gh + 29);
    } else {
      ctx.fillText(`落盤 100tで${Math.round(p.caveInChance100 * 100)}%`, gx, gy + gh + 29);
    }
    // 樋の状態（据えられるか）
    const w = s.weather;
    if (w.wetFrom === 'trough' && w.mode > 0 && p.y > 0) {
      const band = bandOf(p.x);
      const why = troughReason(s);
      const ch = band >= 0 ? bandChance(s, band) : null;
      ctx.fillStyle = !why ? ((ch ?? 0) >= 0.7 ? '#6fb6ff' : '#cfe2ff') : '#999';
      this.fit(!why ? `T: ここに樋（${BAND_NAMES[band]}の帯${w.oddsTomorrow ? `・明日${pct(ch ?? 0)}` : w.rainTomorrow === band ? '・明日雨' : ''}）` : `樋×: ${why}`, gx, gy + gh + 43, GAUGE_W - 20);
    }
  }

  private drawShop(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    const top = T + 4;
    ctx.fillStyle = 'rgba(8,10,16,0.82)';
    ctx.fillRect(0, top, this.shaftW, s.shop.length * 36 + 30);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('地上（1〜8で購入／↓で潜る）', 8, top + 18);
    ctx.font = '11px sans-serif';
    s.shop.forEach((item, i) => {
      const y = top + 26 + i * 36;
      const afford = item.nextCost !== null && p.money >= item.nextCost;
      ctx.fillStyle = item.nextCost === null ? '#333' : afford ? '#24405c' : '#3a2c2c';
      ctx.fillRect(6, y, this.shaftW - 12, 32);
      ctx.fillStyle = afford ? '#fff' : '#bbb';
      ctx.fillText(`${i + 1}.${item.name} Lv${item.level}/${item.maxLevel} ${item.nextCost === null ? 'MAX' : `¥${item.nextCost}`}`, 10, y + 13);
      ctx.fillStyle = '#9aa4b0';
      this.fit(item.desc, 10, y + 27, this.shaftW - 24);
    });
  }

  private drawOver(s: GameState): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, 0, this.W, VIEW_H * T);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe9a8';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(`${s.weather.days}日が過ぎた`, this.W / 2, 180);
    ctx.fillStyle = '#fff';
    ctx.font = '14px sans-serif';
    const m = s.metrics;
    ctx.fillText(`点 ${m.score}（稼ぎ ¥${m.moneyEarned}${m.clearedTick !== null ? '＋核石1000' : ''}）`, this.W / 2, 214);
    ctx.fillText(`濡れた鉱脈 ${m.wetMined}個 ¥${m.wetValueBanked}  樋 ${m.troughsHit}/${m.troughsPlaced} 当たり  雨の足止め ${m.rainSlowTicks}tick`, this.W / 2, 238);
    ctx.fillText('R で同じシードをもう一度', this.W / 2, 266);
    ctx.textAlign = 'left';
  }
}

function isGem(t: number): boolean {
  return t >= TILE.ORE_COPPER && t <= TILE.CORE;
}
