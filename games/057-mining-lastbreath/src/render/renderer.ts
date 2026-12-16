/**
 * 057-mining-lastbreath の描画。core の state を読むだけ（core は触らない）。
 * 横から見た海中の岩場。描画は requestAnimationFrame（main.ts の startLoop）、ロジックは 10tps。
 * 出来事（state.events）を拾って、岩の破片・鉱石のきらめき・泡・数字・揺れ・帯にする。
 */
import { T, ORE, ORE_NAME, DX, DY, type GameState } from '../core/types';
import { UPGRADES, TUNE, hardOf, hitsFor, priceOf, effW, estScale, swimCdOf, oreInfo, digO2At } from '../core/game';
import {
  drawPlayer,
  tileDirt,
  tileRock,
  drawOreChunk,
  drawLegend,
  drawGuideArrow,
  drawBoat,
  drawDiverTank,
  oreOverlay,
  drawCracks,
  drawRubble,
  drawFallWarn,
  ORE_COLOR,
  type LegendItem,
} from './sprites';
import { Interp, Particles, Floaters, Shake, Flash, Light, BannerQueue, SmoothValue, clamp01, easeOutBack, fxRand } from './juice';

export const TS = 32;
const HUD = 70;
const VIEW_ROWS = 16;
const BAG_H = 46;
const LEG_H = 44;
/** 1行 = 2m */
export const M_PER_ROW = 2;

const LAYER_BASE: Record<number, string> = {
  [T.STONE]: '#6f7480',
  [T.HARD]: '#4c5361',
  [T.BASALT]: '#2d2f3d',
  [T.BEDROCK]: '#15161c',
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(170, 2.5);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private cam = new SmoothValue(6, 14 * 32);
  private swingT = -1e9;
  private lastTick = -1;
  private warnT = -1e9;
  private blackT = -1e9;
  private bubbleT = 0;
  /** 船の上のカードの当たり（main.ts のクリック用） */
  cards: { x: number; y: number; w: number; h: number; index: number }[] = [];
  skipRect: { x: number; y: number; w: number; h: number } | null = null;
  bagRects: { x: number; y: number; w: number; h: number; index: number }[] = [];
  /** 観戦の早送り倍率（帯の古さを測る） */
  speed = 1;
  readonly W: number;

  constructor(public canvas: HTMLCanvasElement) {
    this.W = TUNE.W * TS;
    canvas.width = this.W;
    canvas.height = HUD + VIEW_ROWS * TS + BAG_H + LEG_H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.banners.clear();
    this.parts.clear();
    this.floats.clear();
    this.lastTick = -1;
  }

  // ─────────────── 出来事を拾う ───────────────

  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    const cx = (x: number) => x * TS + TS / 2;
    const cy = (y: number) => y * TS + TS / 2;
    for (const e of s.events) {
      const X = cx(e.x);
      const Y = cy(e.y);
      switch (e.kind) {
        case 'hit': {
          this.swingT = now;
          const base = e.v === T.SAND ? '#c8a76a' : LAYER_BASE[e.v ?? T.STONE] ?? '#777';
          this.parts.emit(X, Y, { count: 5, colors: [base, '#ddd'], speed: [40, 120], life: [0.25, 0.5], size: [2, 4], gravity: 60, drag: 2.5 });
          this.flash.hit(`r${e.x},${e.y}`, now, 110);
          this.shake.add(0.04);
          break;
        }
        case 'break': {
          this.swingT = now;
          const base = e.v === T.SAND ? '#c8a76a' : LAYER_BASE[e.v ?? T.STONE] ?? '#777';
          this.parts.emit(X, Y, { count: 14, colors: [base, '#999', '#555'], speed: [60, 200], life: [0.4, 0.9], size: [3, 6], gravity: 90, drag: 2 });
          this.parts.emit(X, Y, { count: 6, colors: ['rgba(200,220,255,0.6)'], speed: [10, 40], life: [0.6, 1.1], size: [3, 6], shape: 'circle', gravity: -60, drag: 1 });
          this.shake.add(e.v === T.BASALT ? 0.16 : 0.08);
          break;
        }
        case 'ore': {
          const col = ORE_COLOR[e.ore ?? 1];
          this.parts.emit(X, Y, { count: 16, colors: [col, '#fff'], speed: [50, 160], life: [0.4, 0.9], size: [2, 4], shape: 'spark', drag: 2 });
          this.floats.add(X, Y - 10, `${ORE_NAME[e.ore ?? 1]} ¥${e.v}`, col, (e.ore ?? 1) >= ORE.GOLD ? 18 : 14, 1.1);
          if ((e.ore ?? 1) >= ORE.GEM) this.shake.add(0.2);
          break;
        }
        case 'oreFull':
          this.floats.add(X, Y - 10, `袋がいっぱい（${ORE_NAME[e.ore ?? 1]}を置いた）`, '#ffb0a0', 13, 1.4);
          break;
        case 'pickup':
          this.floats.add(X, Y - 10, `拾った ${ORE_NAME[e.ore ?? 1]} ¥${e.v}`, ORE_COLOR[e.ore ?? 1], 14, 1);
          break;
        case 'drop':
          this.floats.add(X, Y - 12, `捨てた ${ORE_NAME[e.ore ?? 1]} −¥${e.v}`, '#ff9a8a', 13, 1.1);
          this.parts.emit(X, Y + 6, { count: 6, colors: [ORE_COLOR[e.ore ?? 1], '#555'], speed: [20, 60], angle: Math.PI / 2, spread: 0.8, life: [0.6, 1.2], size: [3, 5], gravity: 140, drag: 1 });
          break;
        case 'warn':
          this.warnT = now;
          this.banners.push('帰り分の酸素を切った！ 浮上を', '#ff6b5a', 'warn', now, at);
          this.shake.add(0.2);
          break;
        case 'blackout':
          this.blackT = now;
          this.banners.push(
            (e.v ? `気絶… 袋（¥${e.v}）を失った` : '気絶…（対照: 袋は残る）') + (TUNE.rescue > 0 && !TUNE.blackoutKeep ? `　救助代 −¥${TUNE.rescue}` : ''),
            '#ff4a4a',
            'end',
            now,
            at,
          );
          this.shake.add(0.6);
          break;
        case 'fallWarn':
          this.floats.add(X, Y - 14, '落石の前触れ！', '#ffd25a', 14, 1.2);
          this.parts.emit(X, Y - TS / 2, { count: 10, colors: ['#e1c896', '#bfa77a'], speed: [10, 40], angle: Math.PI / 2, spread: 0.6, life: [0.5, 1.0], size: [2, 3], gravity: 120, drag: 1 });
          this.shake.add(0.1);
          break;
        case 'fall': {
          const base = e.v === T.SAND ? '#c8a76a' : LAYER_BASE[e.v ?? T.STONE] ?? '#777';
          this.parts.emit(X, Y, { count: 22, colors: [base, '#8a7a60', '#555'], speed: [60, 220], life: [0.5, 1.0], size: [3, 7], gravity: 160, drag: 1.5 });
          this.parts.emit(X, Y, { count: 10, colors: ['rgba(180,170,150,0.45)'], speed: [10, 50], life: [0.8, 1.6], size: [6, 12], shape: 'circle', gravity: -10, drag: 1 });
          this.shake.add(0.35);
          if (e.text === 'path') this.banners.push('帰り道が崩れた！ 掘って抜ける', '#ffb040', 'fall', now, at);
          break;
        }
        case 'spill':
          this.floats.add(X, Y - 12, e.text === 'lost' ? `${ORE_NAME[e.ore ?? 1]}がこぼれて沈んだ −¥${e.v}` : `こぼれた ${ORE_NAME[e.ore ?? 1]}（下で拾える）`, '#ffb0a0', 14, 1.6);
          this.parts.emit(X, Y, { count: 10, colors: [ORE_COLOR[e.ore ?? 1], '#fff'], speed: [20, 70], life: [0.5, 1.0], size: [2, 4], shape: 'spark', drag: 2 });
          break;
        case 'fallHit':
          this.blackT = now;
          this.floats.add(X, Y - 12, `落石に当たった −${e.v}`, '#ff6b5a', 15, 1.3);
          this.shake.add(0.5);
          break;
        case 'sell':
          this.banners.clear();
          if ((e.v ?? 0) > 0) {
            this.floats.add(cx(Math.floor(s.W / 2)), -TS * 1.2, `+¥${e.v}`, '#ffd84a', 24, 1.8);
            this.parts.emit(cx(Math.floor(s.W / 2)), -TS, { count: 18, colors: ['#ffd84a', '#fff3a0'], speed: [60, 180], angle: -Math.PI / 2, spread: 1.4, life: [0.5, 1.1], size: [3, 5], shape: 'circle', gravity: 260 });
          }
          break;
        case 'deepest':
          this.banners.push(`初めて ${(e.v ?? 0) * M_PER_ROW}m に届いた！`, '#7fe0ff', `deep${e.v}`, now, at);
          break;
        case 'diveStart':
          this.parts.clear();
          this.floats.clear();
          this.banners.clear();
          this.banners.push(`${e.v}回目の潜り（全${s.dives}回）`, '#bfe8ff', `dive${e.v}`, now, at);
          break;
        case 'buy':
          this.banners.push(`${UPGRADES[e.text as keyof typeof UPGRADES]?.name ?? ''} を買った`, '#ffd84a', 'buy', now, at);
          break;
        case 'over':
          this.banners.push(`おしまい　売上の合計 ¥${e.v}`, '#ffd84a', 'end', now, at);
          break;
      }
    }
  }

  // ─────────────── 描く ───────────────

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    const Wpx = this.W;
    const viewH = VIEW_ROWS * TS;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const p = s.player;
    const ip = this.interp.get('p', p.x, p.y, now);
    // カメラ: 自分を少し上寄りに（下を広く見せる）
    const targetY = Math.max(-4 * TS, Math.min(s.H * TS - viewH, ip.y * TS - viewH * 0.4));
    const camY = this.cam.update(targetY, dt);
    const sh = this.shake.offset(now, 8);
    const sy = (wy: number) => HUD + wy - camY + sh.y;
    const sx = (wx: number) => wx + sh.x;

    ctx.save();
    ctx.fillStyle = '#05080f';
    ctx.fillRect(0, 0, Wpx, this.canvas.height);
    ctx.beginPath();
    ctx.rect(0, HUD, Wpx, viewH);
    ctx.clip();

    // 空と海
    const surfY = sy(0);
    if (surfY > HUD) {
      const g = ctx.createLinearGradient(0, HUD, 0, surfY);
      g.addColorStop(0, '#f2a65a');
      g.addColorStop(1, '#ffd9a0');
      ctx.fillStyle = g;
      ctx.fillRect(0, HUD, Wpx, surfY - HUD);
    }
    const seaTop = Math.max(HUD, surfY);
    const g2 = ctx.createLinearGradient(0, sy(0), 0, sy(s.H * TS));
    g2.addColorStop(0, '#2b8fc4');
    g2.addColorStop(0.35, '#145a86');
    g2.addColorStop(0.7, '#0a2e4c');
    g2.addColorStop(1, '#040f1d');
    ctx.fillStyle = g2;
    ctx.fillRect(0, seaTop, Wpx, HUD + viewH - seaTop);
    // 水面の波
    if (surfY > HUD - 10 && surfY < HUD + viewH) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= Wpx; x += 8) {
        const yy = surfY + Math.sin(x / 26 + now / 420) * 2.5;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    // 光の筋（浅い所）
    if (camY < 12 * TS) {
      ctx.save();
      ctx.globalAlpha = 0.08 * clamp01(1 - camY / (12 * TS));
      ctx.fillStyle = '#e8f8ff';
      for (let k = 0; k < 5; k++) {
        const x0 = ((k * 173 + now / 60) % (Wpx + 200)) - 100;
        ctx.beginPath();
        ctx.moveTo(x0, seaTop);
        ctx.lineTo(x0 + 40, seaTop);
        ctx.lineTo(x0 + 140, HUD + viewH);
        ctx.lineTo(x0 + 60, HUD + viewH);
        ctx.fill();
      }
      ctx.restore();
    }

    // マス
    const y0 = Math.max(0, Math.floor(camY / TS) - 1);
    const y1 = Math.min(s.H - 1, Math.ceil((camY + viewH) / TS) + 1);
    for (let y = y0; y <= y1; y++)
      for (let x = 0; x < s.W; x++) {
        const i = y * s.W + x;
        const t = s.tiles[i];
        const X = sx(x * TS);
        const Y = sy(y * TS);
        if (t === T.WATER) {
          if (s.loose[i]) drawOreChunk(ctx, X + TS / 2, Y + TS * 0.62 + Math.sin(now / 500 + x) * 1.5, TS * 0.3, ORE_COLOR[s.loose[i]]);
          continue;
        }
        if (t === T.SAND) {
          tileDirt(ctx, X, Y, TS, x, y);
          ctx.fillStyle = 'rgba(230,200,130,0.45)';
          ctx.fillRect(X, Y, TS, TS);
        } else tileRock(ctx, X, Y, TS, x, y, LAYER_BASE[t]);
        if (s.ore[i]) oreOverlay(ctx, X, Y, TS, x, y, s.ore[i], now);
        if (s.rubble[i]) drawRubble(ctx, X, Y, TS, x, y);
        if (s.dmg[i] > 0) drawCracks(ctx, X, Y, TS, clamp01((s.dmg[i] * p.pick) / hardOf(t)), x, y);
        const fl = this.flash.level(`r${x},${y}`, now, 110);
        if (fl > 0) {
          ctx.fillStyle = `rgba(255,255,255,${0.45 * fl})`;
          ctx.fillRect(X, Y, TS, TS);
        }
        // 水に面した縁を明るく（掘れる面）
        if (y > 0 && s.tiles[i - s.W] === T.WATER && t !== T.BEDROCK) {
          ctx.fillStyle = 'rgba(180,230,255,0.18)';
          ctx.fillRect(X, Y, TS, 2);
        }
      }

    // 層の境目の深さ
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = 'rgba(220,235,255,0.75)';
    for (const [row, name] of [
      [TUNE.l1, `${TUNE.l1 * M_PER_ROW}m 岩（硬さ${TUNE.hStone}）`],
      [TUNE.l2, `${TUNE.l2 * M_PER_ROW}m 硬い岩（${TUNE.hHard}）・金`],
      [TUNE.l3, `${TUNE.l3 * M_PER_ROW}m 玄武岩（${TUNE.hBasalt}）・宝石`],
    ] as [number, string][]) {
      const Y = sy(row * TS);
      if (Y < HUD || Y > HUD + viewH) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(2, Y - 8, ctx.measureText(name).width + 8, 15);
      ctx.fillStyle = 'rgba(220,235,255,0.9)';
      ctx.fillText(name, 6, Y + 3);
    }

    // 船
    drawBoat(ctx, sx((Math.floor(s.W / 2) + 0.5) * TS), surfY, TS, now);

    // 帰り道（水面までの一番安い道を点で。岩を掘る所は ×）と落石の前触れ
    const ratio = p.returnEst > 0 ? p.o2 / p.returnEst : 99;
    const lateSet = new Set<number>();
    const pathSet = new Set<number>();
    if (s.phase === 'dive' && p.y > 0) {
      const danger = ratio < 1.3;
      const dotCol = danger ? `rgba(255,110,90,${0.55 + 0.35 * Math.sin(now / 120)})` : 'rgba(190,240,255,0.35)';
      const w = effW(p.bagW, s.upgrades.bag);
      let at = p.y * s.W + p.x;
      let j = s.surfNext[at];
      let ticks = Math.max(0, p.cd);
      for (let k = 0; k < 200 && j >= 0; k++) {
        const x = j % s.W;
        const y = (j / s.W) | 0;
        const dy = y - ((at / s.W) | 0);
        if (s.tiles[j] !== T.WATER) ticks += Math.max(1, Math.ceil(hardOf(s.tiles[j]) / p.pick) - s.dmg[j]) * TUNE.digCd;
        ticks += swimCdOf(w, s.upgrades.fins, dy < 0 ? 0 : 2);
        pathSet.add(j);
        for (const f of s.falls) if (f.y * s.W + f.x === j && f.t <= ticks) lateSet.add(j);
        if (s.tiles[j] !== T.WATER) {
          ctx.strokeStyle = 'rgba(255,190,120,0.85)';
          ctx.lineWidth = 2.5;
          const X = sx(x * TS + TS / 2);
          const Y = sy(y * TS + TS / 2);
          ctx.beginPath();
          ctx.moveTo(X - 6, Y - 6);
          ctx.lineTo(X + 6, Y + 6);
          ctx.moveTo(X + 6, Y - 6);
          ctx.lineTo(X - 6, Y + 6);
          ctx.stroke();
          ctx.lineWidth = 1;
        } else {
          ctx.fillStyle = dotCol;
          ctx.beginPath();
          // 深い所ほど点を大きく（暗い水でも見える）
          ctx.arc(sx(x * TS + TS / 2), sy(y * TS + TS / 2), (danger ? 3.5 : 2.5) + Math.min(2.5, y / 20), 0, Math.PI * 2);
          ctx.fill();
        }
        at = j;
        j = s.surfNext[j];
      }
    }
    for (const f of s.falls) {
      const late = lateSet.has(f.y * s.W + f.x);
      const onPath = pathSet.has(f.y * s.W + f.x);
      drawFallWarn(ctx, sx(f.x * TS), sy(f.y * TS), TS, clamp01(f.t / (TUNE.fallDelay + TUNE.fallDelayR)), late, now, (f.t / 10).toFixed(1), !onPath);
    }

    // 自分（ダイバー）
    const PX = sx(ip.x * TS + TS / 2);
    const PY = sy(ip.y * TS + TS / 2);
    const swing = clamp01(1 - (now - this.swingT) / 220);
    const face = p.face === 3 ? -1 : p.face === 1 ? 1 : ip.face;
    const hurt = clamp01(1 - (now - this.blackT) / 600);
    const heavy = p.bagCap > 0 ? clamp01(p.bagW / Math.min(p.bagCap, 30)) : 0;
    drawDiverTank(ctx, PX - face * TS * 0.28, PY - TS * 0.05, TS, face, p.o2 / p.o2Max);
    drawPlayer(ctx, PX, PY + Math.sin(now / 380) * 1.5 + heavy * 2, TS * 1.05, {
      face,
      body: '#2a6fd6',
      tool: 'pick',
      lamp: true,
      walk: ip.moving ? ip.walk : 0,
      swing,
      flash: hurt,
      idle: now,
    });
    // 泡
    this.bubbleT += dt;
    const climbing = ip.moving && p.face === 0;
    if (s.phase === 'dive' && p.y > 0 && climbing && p.y < p.maxDepth - 2) {
      // 上りの手触り: 水面まで n m と、足元から立ち上る泡
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      const lbl = `水面まで ${p.y * M_PER_ROW}m`;
      ctx.strokeText(lbl, PX, PY + TS * 0.95);
      ctx.fillStyle = '#bfe8ff';
      ctx.fillText(lbl, PX, PY + TS * 0.95);
      ctx.textAlign = 'left';
      ctx.lineWidth = 1;
      if (this.bubbleT > 0.12) {
        this.bubbleT = 0;
        this.parts.emit(PX + (fxRand() - 0.5) * TS * 0.6, PY + TS * 0.4, { count: 2, colors: ['rgba(220,245,255,0.8)'], speed: [40, 80], angle: Math.PI / 2, spread: 0.4, life: [0.4, 0.8], size: [2, 3], shape: 'ring', gravity: -20, drag: 1 });
      }
    }
    if (s.phase === 'dive' && p.y > 0 && this.bubbleT > 0.35) {
      this.bubbleT = 0;
      this.parts.emit(PX + face * 4, PY - TS * 0.35, { count: 1 + (fxRand() < 0.4 ? 1 : 0), colors: ['rgba(220,245,255,0.85)'], speed: [15, 35], angle: -Math.PI / 2, spread: 0.5, life: [0.9, 1.6], size: [2, 4], shape: 'ring', gravity: -40, drag: 0.5 });
    }
    this.parts.draw(ctx, -sh.x, camY - HUD - sh.y);
    this.floats.draw(ctx, -sh.x, camY - HUD - sh.y);

    // 暗さ（深いほど暗く、ランプの所だけ明るい）
    const depthK = clamp01((ip.y - 6) / 40);
    this.light.draw(ctx, 0, HUD, Wpx, viewH, 0.15 + 0.45 * depthK, '#01040c', [{ x: PX, y: PY - HUD, r: TS * (5.6 + 0.6 * Math.sin(now / 900)), power: 1, flicker: 0.05 }], now);

    // 帰りが危ない: 縁を赤く・上への矢印
    if (s.phase === 'dive' && p.y > 0 && ratio < 1.3) {
      const k = clamp01((1.3 - ratio) / 0.5);
      const pulse = 0.5 + 0.5 * Math.sin(now / (ratio < 1 ? 90 : 160));
      const gg = ctx.createRadialGradient(Wpx / 2, HUD + viewH / 2, viewH * 0.3, Wpx / 2, HUD + viewH / 2, viewH * 0.75);
      gg.addColorStop(0, 'rgba(255,40,30,0)');
      gg.addColorStop(1, `rgba(255,40,30,${(0.15 + 0.3 * k) * (0.6 + 0.4 * pulse)})`);
      ctx.fillStyle = gg;
      ctx.fillRect(0, HUD, Wpx, viewH);
      drawGuideArrow(ctx, PX, PY - TS * 1.4, -Math.PI / 2, 22, now, '#ff8a6a', 20);
    }
    ctx.restore();

    this.drawHud(s, now, ratio);
    this.drawBag(s);
    this.drawLegendRow();
    if (s.phase === 'boat') this.drawBoatPanel(s, now);
    else {
      this.cards = [];
      this.skipRect = null;
    }
    this.drawBanner(s, now);
  }

  private drawHud(s: GameState, now: number, ratio: number): void {
    const ctx = this.ctx;
    const p = s.player;
    const Wpx = this.W;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, Wpx, HUD);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8f0ff';
    ctx.textBaseline = 'middle';
    const diveN = Math.min(s.dive + 1, s.dives);
    ctx.fillText(`${diveN}/${s.dives}回目　深さ ${p.y * M_PER_ROW}m（最深 ${s.deepest * M_PER_ROW}m）`, 10, 14);
    // 岩の揺れ（叩くほど揺れ、揺れているほど落石の前触れが出やすい）
    if (s.phase === 'dive' && TUNE.fallP > 0) {
      const qk = clamp01(p.quake / 12);
      const qx = 330;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = qk > 0.5 ? '#ffb040' : '#9fb3cc';
      ctx.fillText('揺れ', qx, 14);
      ctx.fillStyle = '#1b2a40';
      ctx.fillRect(qx + 30, 8, 80, 12);
      ctx.fillStyle = qk > 0.5 ? '#ff9a40' : '#c8b07a';
      ctx.fillRect(qx + 30 + (qk > 0.5 ? Math.sin(now / 40) * 1.5 : 0), 8, 80 * qk, 12);
      ctx.strokeStyle = '#4a5f7d';
      ctx.strokeRect(qx + 30.5, 8.5, 79, 11);
      // 叩くのを止めると収まるまでの目安（揺れが 0.5 を切るまで）
      if (p.quake > 0.5) {
        const n = Math.log(0.5 / p.quake) / Math.log(TUNE.quakeDecay);
        ctx.font = '11px sans-serif';
        ctx.fillStyle = '#9fb3cc';
        ctx.fillText(`止めると約${Math.ceil(n / 10)}秒で収まる`, qx + 116, 14);
      }
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(`売上 ¥${s.metrics.earned}　手持ち ¥${s.money}`, Wpx - 10, 14);
    ctx.textAlign = 'left';
    // 酸素の帯
    const bx = 10;
    const by = 30;
    const bw = Wpx - 20;
    const bh = 22;
    const frac = clamp01(p.o2 / p.o2Max);
    const est = clamp01(p.returnEst / p.o2Max);
    ctx.fillStyle = '#1b2a40';
    ctx.fillRect(bx, by, bw, bh);
    const col = ratio < 1 ? '#ff4a3a' : ratio < 1.3 ? '#ffb040' : '#4fd0ff';
    ctx.fillStyle = col;
    ctx.fillRect(bx, by, bw * frac, bh);
    // 帰り分（赤い斜線の区間）
    if (s.phase === 'dive' && p.y > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw * est, bh);
      ctx.clip();
      ctx.fillStyle = 'rgba(255,80,60,0.35)';
      ctx.fillRect(bx, by, bw * est, bh);
      ctx.strokeStyle = 'rgba(255,200,190,0.5)';
      for (let x = -bh; x < bw * est; x += 8) {
        ctx.beginPath();
        ctx.moveTo(bx + x, by + bh);
        ctx.lineTo(bx + x + bh, by);
        ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx + bw * est - 1.5, by - 3, 3, bh + 6);
      // 間に合わない落石の分（橙の区間）
      if (p.returnRisk > 0) {
        const rk = clamp01((p.returnEst + p.returnRisk) / p.o2Max);
        ctx.fillStyle = `rgba(255,170,40,${0.5 + 0.3 * Math.sin(now / 110)})`;
        ctx.fillRect(bx + bw * est, by + 3, bw * (rk - est), bh - 6);
      }
      // 向いている岩の鉱石を取ったら: 帰り分がどこまで伸びるかの点線
      const fx = p.x + DX[p.face];
      const fy = p.y + DY[p.face];
      const fi = fy * s.W + fx;
      if (fx >= 0 && fy >= 0 && fx < s.W && fy < s.H && s.ore[fi] && s.tiles[fi] !== T.WATER) {
        const inf = oreInfo(s.ore[fi]);
        const w0 = effW(p.bagW, s.upgrades.bag);
        const w1 = effW(Math.min(p.bagCap, p.bagW + inf.w), s.upgrades.bag);
        const left = Math.max(1, Math.ceil(hardOf(s.tiles[fi]) / p.pick) - s.dmg[fi]);
        const after = p.returnEst * estScale(w0, w1, s.upgrades.fins) + left * digO2At(p.y, w0);
        // 取った後の帰り分の位置に点線。崩すまでの酸素を引いた残りが届かなければ赤
        const ok = p.o2 - left * digO2At(p.y, w0) > after;
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = ok ? 'rgba(255,255,255,0.95)' : 'rgba(255,90,70,0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx + bw * clamp01(after / p.o2Max), by - 5);
        ctx.lineTo(bx + bw * clamp01(after / p.o2Max), by + bh + 5);
        ctx.stroke();
        ctx.restore();
        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = ok ? '#fff' : '#ff8a7a';
        ctx.fillText(`${ORE_NAME[s.ore[fi]]}を取ったら${ok ? '' : ' 帰れない'}`, Math.min(bx + bw * clamp01(after / p.o2Max) + 4, bx + bw - 120), by + bh + 11);
      }
    }
    const wk = clamp01(1 - (now - this.warnT) / 1500);
    if (wk > 0) {
      ctx.fillStyle = `rgba(255,255,255,${0.5 * wk * (0.5 + 0.5 * Math.sin(now / 60))})`;
      ctx.fillRect(bx, by, bw, bh);
    }
    ctx.strokeStyle = '#9ab';
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 3;
    const sec = (v: number) => Math.max(0, Math.round(v / Math.max(0.5, p.drain || 1) / 10));
    const txt =
      s.phase === 'boat'
        ? '船の上（酸素は満タンに戻る）'
        : p.y === 0
          ? `酸素 ${Math.round(p.o2)}　下へ潜る`
          : `酸素 ${Math.round(p.o2)}（約${sec(p.o2)}秒）｜帰り分 ${Math.round(p.returnEst)}${p.returnRisk > 0 ? `＋落石 ${Math.round(p.returnRisk)}` : ''}${ratio < 1 ? '　足りない！ 捨てて軽く' : ratio < 1.3 ? '　そろそろ帰る' : `　あと ${Math.round(p.o2 - p.returnEst)} 使える`}`;
    ctx.fillText(txt, bx + 8, by + bh / 2 + 1);
    ctx.shadowBlur = 0;
    if (ratio < 1 && s.phase === 'dive' && p.y > 0) {
      ctx.strokeStyle = `rgba(255,80,60,${0.5 + 0.5 * Math.sin(now / 90)})`;
      ctx.lineWidth = 3;
      ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.lineWidth = 1;
    }
    ctx.textBaseline = 'alphabetic';
  }

  private drawBag(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    const y = HUD + VIEW_ROWS * TS;
    ctx.fillStyle = '#111a28';
    ctx.fillRect(0, y, this.W, BAG_H);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#e8f0ff';
    ctx.textBaseline = 'middle';
    const cap = Math.min(p.bagCap, 99);
    const val = p.bag.reduce((a, b) => a + b.v, 0);
    ctx.fillText(`袋 ${p.bagW}/${p.bagCap > 999 ? '∞' : cap}　¥${val}`, 8, y + BAG_H / 2);
    // 重さの升（1升＝重さ1）
    const x0 = 140;
    const cell = Math.min(22, (this.W - x0 - 10) / Math.max(cap, 1));
    this.bagRects = [];
    let cx = x0;
    p.bag.forEach((b, i) => {
      const w = b.w * cell;
      ctx.fillStyle = '#26364d';
      ctx.fillRect(cx + 1, y + 8, w - 2, BAG_H - 16);
      drawOreChunk(ctx, cx + w / 2, y + BAG_H / 2, Math.min(11, w * 0.35), ORE_COLOR[b.ore]);
      this.bagRects.push({ x: cx, y: y + 6, w, h: BAG_H - 12, index: i });
      cx += w;
    });
    ctx.strokeStyle = '#4a5f7d';
    for (let k = 0; k < cap && p.bagCap < 999; k++) ctx.strokeRect(x0 + k * cell + 0.5, y + 8.5, cell - 1, BAG_H - 17);
    if (p.bag.length) {
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#9fb3cc';
      ctx.textAlign = 'right';
      ctx.fillText('X: 一番安い物を捨てる', this.W - 6, y + BAG_H - 6);
      ctx.textAlign = 'left';
    }
    ctx.textBaseline = 'alphabetic';
  }

  private drawLegendRow(): void {
    const ctx = this.ctx;
    const y = HUD + VIEW_ROWS * TS + BAG_H;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, y, this.W, LEG_H);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { tool: 'pick', lamp: true, body: '#2a6fd6' }) },
      { label: '砂', draw: (c, x, yy, s) => { tileDirt(c, x, yy, s, 1, 1); c.fillStyle = 'rgba(230,200,130,0.45)'; c.fillRect(x, yy, s, s); } },
      { label: '岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 1, 2, LAYER_BASE[T.STONE]) },
      { label: '硬い岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 2, 1, LAYER_BASE[T.HARD]) },
      { label: '玄武岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 1, 1, LAYER_BASE[T.BASALT]) },
      { label: `銅¥${TUNE.vCopper}/${TUNE.wCopper}kg`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[1]) },
      { label: `銀¥${TUNE.vSilver}/${TUNE.wSilver}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[2]) },
      { label: `金¥${TUNE.vGold}/${TUNE.wGold}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[3]) },
      { label: `宝石¥${TUNE.vGem}/${TUNE.wGem}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[4]) },
      { label: '崩れ岩', draw: (c, x, yy, s) => { tileRock(c, x, yy, s, 3, 3, LAYER_BASE[T.STONE]); drawRubble(c, x, yy, s, 3, 3); } },
      { label: '落石の前触れ', draw: (c, x, yy, s) => drawFallWarn(c, x, yy, s, 0.5, false, 0) },
      { label: '帰り道', draw: (c, x, yy, s) => { c.fillStyle = 'rgba(190,240,255,0.8)'; for (let k = 0; k < 3; k++) { c.beginPath(); c.arc(x + 3 + k * (s / 3), yy + s / 2, 2.5, 0, 7); c.fill(); } } },
    ];
    drawLegend(ctx, 6, y + 3, 17, items, this.W - 12);
  }

  private drawBoatPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    const Wpx = this.W;
    const top = HUD + 54;
    ctx.fillStyle = 'rgba(5,10,20,0.86)';
    ctx.fillRect(20, top, Wpx - 40, VIEW_ROWS * TS - 64);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd84a';
    ctx.font = 'bold 20px sans-serif';
    const r = s.results[s.results.length - 1];
    ctx.fillText(
      s.over ? `おしまい　売上の合計 ¥${s.metrics.earned}` : `${s.dive}回目の潜り: ${r?.blackout ? `気絶して袋を失った${r.earned < 0 ? `（救助代 −¥${-r.earned}）` : ''}` : `売上 +¥${r?.earned ?? 0}`}`,
      Wpx / 2,
      top + 34,
    );
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#cfe0f5';
    if (r) {
      const parts = r.bag.map((n, i) => (n ? `${ORE_NAME[i + 1]}×${n}` : '')).filter(Boolean).join(' ');
      ctx.fillText(`深さ ${r.maxDepth * M_PER_ROW}m　酸素の残り ${Math.round(r.o2Left * 100)}%　袋 ${parts || '空'}${r.drops ? `　捨てた ${r.drops}個` : ''}`, Wpx / 2, top + 60);
    }
    // 潜りごとの売上の棒
    const bw = 34;
    const bx0 = Wpx / 2 - (s.dives * (bw + 6)) / 2;
    const maxE = Math.max(30, ...s.metrics.perDive);
    s.metrics.perDive.forEach((e, i) => {
      const h = (Math.max(0, e) / maxE) * 60;
      ctx.fillStyle = s.results[i]?.blackout ? '#ff5a4a' : '#ffd84a';
      ctx.fillRect(bx0 + i * (bw + 6), top + 140 - h, bw, Math.max(2, h));
      ctx.fillStyle = '#cfe0f5';
      ctx.font = '11px sans-serif';
      ctx.fillText(`¥${e}`, bx0 + i * (bw + 6) + bw / 2, top + 152);
    });
    this.cards = [];
    this.skipRect = null;
    if (s.over) {
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#cfe0f5';
      ctx.fillText('R でもう一度（次のシード）', Wpx / 2, top + 200);
      ctx.textAlign = 'left';
      return;
    }
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8f0ff';
    ctx.fillText(`手持ち ¥${s.money}　強化を1つ（1〜3 / タップ）`, Wpx / 2, top + 186);
    const cw = (Wpx - 80) / 3;
    s.offers.forEach((id, i) => {
      const x = 30 + i * (cw + 10);
      const y = top + 200;
      const h = 128;
      const lv = s.upgrades[id];
      const pr = priceOf(lv);
      const ok = s.money >= pr;
      const pop = easeOutBack(clamp01((now % 100000) / 300));
      ctx.fillStyle = ok ? '#1d3a5a' : '#2a2a30';
      ctx.fillRect(x, y, cw, h * pop);
      ctx.strokeStyle = ok ? '#ffd84a' : '#555';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cw, h);
      ctx.lineWidth = 1;
      ctx.fillStyle = ok ? '#fff' : '#888';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`${i + 1}. ${UPGRADES[id].name}`, x + cw / 2, y + 26);
      ctx.font = '12px sans-serif';
      ctx.fillText(UPGRADES[id].desc, x + cw / 2, y + 52);
      ctx.fillText(`段 ${lv} → ${lv + 1}`, x + cw / 2, y + 72);
      // 買うと何が変わるか（層が開く飛びを数で見せる）
      ctx.fillStyle = ok ? '#9fe0ff' : '#778';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(upgradeJump(s, id), x + cw / 2, y + 92);
      ctx.fillStyle = ok ? '#ffd84a' : '#c66';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`¥${pr}${ok ? '' : '（足りない）'}`, x + cw / 2, y + 116);
      this.cards.push({ x, y, w: cw, h, index: i });
    });
    const sk = { x: Wpx / 2 - 90, y: top + 340, w: 180, h: 34 };
    ctx.fillStyle = '#33415a';
    ctx.fillRect(sk.x, sk.y, sk.w, sk.h);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('買わずに潜る（Enter）', Wpx / 2, sk.y + 22);
    this.skipRect = sk;
    ctx.textAlign = 'left';
  }

  private drawBanner(s: GameState, now: number): void {
    const b = this.banners.get(now, 2000, 2500 * this.speed, s.tick * 100);
    if (!b) return;
    const ctx = this.ctx;
    const k = b.k;
    const a = k < 0.15 ? k / 0.15 : k > 0.8 ? (1 - k) / 0.2 : 1;
    const sc = easeOutBack(clamp01(k / 0.2));
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    const y = HUD + 28;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, y - 20, this.W, 40);
    ctx.translate(this.W / 2, y);
    ctx.scale(sc, sc);
    ctx.textAlign = 'center';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = b.b.color;
    ctx.fillText(b.b.text + (b.b.n > 1 ? ` ×${b.b.n}` : ''), 0, 8);
    ctx.restore();
  }
}

/** 船の上のカード: 買うと何が変わるか（玄武岩 8→4回 など） */
function upgradeJump(s: GameState, id: string): string {
  const u = s.upgrades;
  if (id === 'pick') {
    const p = 1 + u.pick;
    return `玄武岩 ${hitsFor(T.BASALT, p)}→${hitsFor(T.BASALT, p + 1)}回・硬い岩 ${hitsFor(T.HARD, p)}→${hitsFor(T.HARD, p + 1)}回`;
  }
  if (id === 'tank') {
    const a = TUNE.o2 + TUNE.o2Tank * u.tank;
    return `酸素 ${a}→${a + TUNE.o2Tank}（約${Math.round(a / 10)}→${Math.round((a + TUNE.o2Tank) / 10)}秒）`;
  }
  if (id === 'bag') {
    const a = TUNE.bag + TUNE.bagUp * u.bag;
    return `袋 ${a}→${a + TUNE.bagUp}kg・重さの罰 −${TUNE.bagFloat * (u.bag + 1)}kg`;
  }
  const w = TUNE.bag + TUNE.bagUp * u.bag;
  return `満杯(${w}kg)で1マス ${swimCdOf(effW(w, u.bag), u.fins, 2)}→${swimCdOf(effW(w, u.bag), u.fins + 1, 2)}tick`;
}
