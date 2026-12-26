import { KIND, TIER_NAMES, TIER_STEP, TUNE } from '../core/game';
import { ALL_ITEMS, ITEM_DESC, ITEM_NAME, type Enemy, type GameState, type ItemId, type StageCard } from '../core/types';
import {
  drawBoss,
  drawBug,
  drawChest,
  drawItemIcon,
  drawLegend,
  drawPlayer,
  drawShadow,
  drawSmallRock,
  drawSpit,
  drawTeleporter,
  drawTree,
  tileGrass,
  tileSand,
  tileSea,
  type LegendItem,
} from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Particles, Shake, SmoothValue, clamp01, duskVignette, easeOutBack, hereMarker } from './juice';

export const CW = 1024;
export const CH = 768;
const TOP = 56;
const BH = 560;
const TS = 40;
const PANEL = TOP + BH;

const TIER_COL = ['#6fd38a', '#c6dd5a', '#f2c94c', '#f2994a', '#eb5757', '#c33fd1', '#8a2be2', '#ff2a6d'];

interface Bolt {
  pts: number[];
  t0: number;
}
interface Ring {
  x: number;
  y: number;
  r: number;
  t0: number;
  color: string;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(100, 2.5);
  private parts = new Particles(900);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private banners = new BannerQueue();
  private camX = new SmoothValue(8, 12);
  private camY = new SmoothValue(8, 12);
  private bolts: Bolt[] = [];
  private rings: Ring[] = [];
  private hurtT = -1e9;
  private swingT = -1e9;
  private bg: HTMLCanvasElement | null = null;
  private bgKey = '';
  private cam = { x: 0, y: 0 };
  private tally = { gun: 0, blast: 0, bolt: 0, ring: 0 };
  private lastStage = -1;
  /** 島を抜けた時の戦績カード（出した時刻） */
  private card: { c: StageCard; t0: number } | null = null;
  /** 生きている敵の数（群れが重なった時に小虫を小さく描く） */
  private crowd = 0;
  /** 終わりの 4 島の戦績が出た時刻 */
  private endT = -1;
  /** 前のフレームで「今起動すれば持ち越せる」だったか */
  private carryLive = false;
  /** 輪の脈（広がる輪） */
  private pulses: { x: number; y: number; r: number; t0: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = CW;
    canvas.height = CH;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.interp = new Interp(100, 2.5);
    this.parts.clear();
    this.floats.clear();
    this.banners = new BannerQueue();
    this.bolts = [];
    this.rings = [];
    this.bgKey = '';
    this.lastStage = -1;
    this.card = null;
    this.endT = -1;
    this.pulses = [];
    this.tally = { gun: 0, blast: 0, bolt: 0, ring: 0 };
  }

  /** 画面の座標 → 島のマス */
  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px + this.cam.x) / TS, y: (py - TOP + this.cam.y) / TS };
  }

  /** 1 tick 進んだ後の出来事を拾う */
  consume(s: GameState): void {
    const now = performance.now();
    const at = s.tick * 100;
    for (const e of s.events) {
      switch (e.k) {
        case 'hit': {
          this.flash.hit(e.id, now, 90);
          if (e.src === 'ring') break; // 輪の脈は数字を出さない（粒子と輪で見せる）
          const col = e.src === 'blast' ? '#ffb347' : e.src === 'bolt' ? '#8fe0ff' : '#fff6c2';
          this.floats.addSum(e.x * TS, e.y * TS - 14, e.src, e.v, col, e.src === 'gun' ? 12 : 13, 0.6, 46);
          if (e.src === 'gun') this.parts.emit(e.x * TS, e.y * TS, { count: 3, colors: ['#fff3b0', '#ffd27a'], speed: [40, 120], life: [0.1, 0.25], size: [1.5, 3], shape: 'spark' });
          break;
        }
        case 'kill': {
          const big = e.kind === 'boss' ? 3 : e.kind === 'brute' ? 1.6 : 1;
          const col = e.kind === 'mite' ? ['#a07a3c', '#6b4f22', '#d8b46a'] : e.kind === 'spitter' ? ['#c8603a', '#8ee04e'] : e.kind === 'brute' ? ['#4f5f8c', '#9aa8d0'] : ['#8a2b2b', '#ffcf5a', '#fff'];
          this.parts.emit(e.x * TS, e.y * TS, { count: Math.round(7 * big), colors: col, speed: [60, 200 * big], life: [0.25, 0.6], size: [2, 4 * big], shape: 'square', drag: 3 });
          if (e.gold > 0) this.floats.addSum(e.x * TS, e.y * TS - 26, 'gold', e.gold, '#ffd84a', 13, 0.8, 90, (v) => `+¥${Math.round(v)}`);
          if (e.src !== 'gun' && e.src !== 'clear') this.tally[e.src]++;
          else if (e.src === 'gun') this.tally.gun++;
          if (e.kind === 'boss') {
            this.shake.add(0.8);
            this.banners.push(s.tele.charge < 1 ? `ぬしを倒した！ 残りの溜め ${Math.ceil((1 - s.tele.charge) * 100)}% は ×${TUNE.bossFast} の速さ` : 'ぬしを倒した！', '#ffd84a', 'boss', now, at);
          }
          break;
        }
        case 'blast': {
          this.rings.push({ x: e.x * TS, y: e.y * TS, r: e.r * TS, t0: now, color: '#ff9a3c' });
          this.parts.emit(e.x * TS, e.y * TS, { count: 6, colors: ['#ffcf5a', '#ff7a2c', '#ffeab0'], speed: [60, e.r * TS * 3], life: [0.15, 0.4], size: [2, 5], shape: 'circle', drag: 4 });
          this.parts.emit(e.x * TS, e.y * TS, { count: 2, colors: ['rgba(80,70,60,0.6)'], speed: [10, 40], life: [0.5, 0.9], size: [6, 12], shape: 'smoke' });
          this.shake.add(0.05);
          break;
        }
        case 'bolt':
          this.bolts.push({ pts: e.pts.map((v) => v * TS), t0: now });
          if (this.bolts.length > 20) this.bolts.shift();
          break;
        case 'shot':
          this.swingT = now;
          break;
        case 'hurt':
          this.hurtT = now;
          this.flash.hit('p', now, 150);
          this.shake.add(Math.min(0.5, 0.12 + e.v / 60));
          this.floats.add(s.player.x * TS, s.player.y * TS - 30, `-${e.v}`, '#ff6b6b', 15, 0.8);
          break;
        case 'open':
          this.parts.emit(e.x * TS, e.y * TS, { count: 26, colors: e.big ? ['#d9a6ff', '#ffffff', '#b87cff'] : ['#ffe066', '#ffffff', '#ffb347'], speed: [80, 260], life: [0.4, 0.9], size: [2, 4], shape: 'spark', gravity: 200 });
          this.floats.add(e.x * TS, e.y * TS - 30, `${ITEM_NAME[e.item]}${e.n > 1 ? ' ×' + e.n : ''}`, e.big ? '#d9a6ff' : '#ffe066', 16, 1.4);
          this.floats.add(e.x * TS, e.y * TS - 10, `-¥${e.price}`, '#ffd84a', 12, 0.9);
          this.banners.push(`${ITEM_NAME[e.item]} ×${e.n} — ${ITEM_DESC[e.item]}`, e.big ? '#d9a6ff' : '#ffe066', 'open', now, at);
          this.shake.add(0.12);
          break;
        case 'poor':
          this.floats.add(e.x * TS, e.y * TS - 30, `¥${e.price} 足りない`, '#ff8a8a', 13, 0.8);
          break;
        case 'tier':
          this.banners.push(`難易度が上がった: ${e.name}${TUNE.carry > 0 && s.tele.state === 'idle' && s.stage + 1 < s.stages && this.carryLive ? '——この島のお金の持ち越しは無くなった' : ''}`, TIER_COL[e.tier] ?? '#fff', 'tier', now, at);
          this.shake.add(0.15);
          break;
        case 'spawn':
          this.rings.push({ x: e.x * TS, y: e.y * TS, r: (e.n > 6 ? 1.8 : 0.9) * TS, t0: now, color: '#c050ff' });
          break;
        case 'slam':
          this.rings.push({ x: e.x * TS, y: e.y * TS, r: e.r * TS, t0: now, color: '#ff4040' });
          this.parts.emit(e.x * TS, e.y * TS, { count: 22, colors: ['#8a6a4a', '#5a4630', '#c8a070'], speed: [80, 260], life: [0.3, 0.7], size: [2, 5], shape: 'square', gravity: 300, drag: 2 });
          this.shake.add(0.45);
          break;
        case 'spitShot':
          this.parts.emit(e.x * TS, e.y * TS, { count: 5, colors: ['#8ee04e', '#c8ff9a'], speed: [30, 90], life: [0.2, 0.4], size: [2, 3], shape: 'circle' });
          break;
        case 'teleOn':
          this.banners.push(`転送の環が起動！ ぬしが来る（輪の中で溜まる・溜めの敵 ×${s.tele.mul.toFixed(2)}）`, '#9fe8ff', 'tele', now, at);
          this.shake.add(0.4);
          break;
        case 'charged':
          this.banners.push('溜め切った！ ぬしを倒せば次の島へ', '#ffe27a', 'charged', now, at);
          break;
        case 'clear':
          {
            const cc = s.metrics.stageCards[s.metrics.stageCards.length - 1];
            this.banners.push(`島 ${e.stage} を抜けた！ 残った ${e.melt} 体が溶けた${cc?.carry ? `・¥${cc.carry} を次の島へ` : ''}`, '#ffe27a', 'clear', now, at);
          }
          {
            const c = s.metrics.stageCards[s.metrics.stageCards.length - 1];
            if (c) this.card = { c, t0: now };
          }
          this.shake.add(0.6);
          for (let i = 0; i < 4; i++) this.parts.emit(s.player.x * TS, s.player.y * TS, { count: 20, colors: ['#ffe27a', '#9fe8ff', '#fff'], speed: [120, 380], life: [0.6, 1.2], size: [2, 5], shape: 'spark' });
          break;
        case 'dash':
          this.parts.emit(e.x * TS, e.y * TS, { count: 10, colors: ['rgba(220,230,255,0.8)'], speed: [20, 80], life: [0.3, 0.5], size: [4, 8], shape: 'smoke' });
          break;
        case 'heal':
          break;
        case 'vanish':
          this.parts.emit(e.x * TS, e.y * TS, { count: 18, colors: ['#c8a46a', '#7a5a30', '#ffb347'], speed: [40, 160], life: [0.5, 1.0], size: [2, 5], shape: 'smoke' });
          this.floats.add(e.x * TS, e.y * TS - 24, '段が上がって箱が消えた', '#ffb347', 13, 1.2);
          break;
        case 'pulse':
          this.pulses.push({ x: e.x * TS, y: e.y * TS, r: e.r * TS, t0: now });
          if (this.pulses.length > 4) this.pulses.shift();
          this.shake.add(0.08);
          break;
      }
    }
    this.carryLive = s.est.carryNow > 0;
    if (s.over && this.endT < 0) this.endT = now;
    if (s.over) this.banners.push(s.won ? `4 つの島を抜けた！ 点 ${s.metrics.score}` : `倒れた… 島 ${s.stage + 1}・係数 ×${s.coef.toFixed(2)}・点 ${s.metrics.score}`, s.won ? '#ffe27a' : '#ff6b6b', 'end', now, at);
  }

  private buildBg(s: GameState): void {
    const key = `${s.seed}:${s.stage}`;
    if (this.bgKey === key && this.bg) return;
    this.bgKey = key;
    const cv = this.bg ?? document.createElement('canvas');
    cv.width = s.W * TS;
    cv.height = s.H * TS;
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    for (let y = 0; y < s.H; y++)
      for (let x = 0; x < s.W; x++) {
        const t = s.tiles[y * s.W + x];
        const px = x * TS;
        const py = y * TS;
        if (t === 0) tileSea(c, px, py, TS, x, y, 0, 0);
        else if (t === 4) tileSand(c, px, py, TS, x, y);
        else tileGrass(c, px, py, TS, x, y);
      }
    // 岩と木は草の上に
    for (let y = 0; y < s.H; y++)
      for (let x = 0; x < s.W; x++) {
        const t = s.tiles[y * s.W + x];
        if (t === 2) drawSmallRock(c, x * TS, y * TS, TS, x, y, 0);
      }
    this.bg = cv;
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    if (s.stage !== this.lastStage) {
      this.lastStage = s.stage;
      this.parts.clear();
      this.floats.clear();
      this.camX.v = null;
      this.camY.v = null;
    }
    this.buildBg(s);
    this.shake.update(dt);
    this.parts.update(dt);
    this.floats.update(dt);
    const pp = this.interp.get('p', s.player.x, s.player.y, now);
    const tx = Math.max(0, Math.min(s.W * TS - CW, pp.x * TS - CW / 2));
    const ty = Math.max(0, Math.min(s.H * TS - BH, pp.y * TS - BH / 2));
    this.cam.x = this.camX.update(tx, dt);
    this.cam.y = this.camY.update(ty, dt);
    const sh = this.shake.offset(now, 9);
    ctx.fillStyle = '#0b1a26';
    ctx.fillRect(0, 0, CW, CH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, TOP, CW, BH);
    ctx.clip();
    ctx.translate(Math.round(-this.cam.x + sh.x), Math.round(TOP - this.cam.y + sh.y));
    this.drawWorld(s, now, pp);
    ctx.restore();
    // 時計が進むほど空が赤い（係数 1→7 で 0→1）
    const red = clamp01((s.coef - 1) / 7);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, TOP, CW, BH);
    ctx.clip();
    ctx.translate(0, TOP);
    ctx.fillStyle = `rgba(150,20,30,${0.18 * red})`;
    ctx.fillRect(0, 0, CW, BH);
    duskVignette(ctx, CW, BH, 0.25 + red * 0.6);
    // 被弾の赤い縁
    const hk = clamp01(1 - (now - this.hurtT) / 300);
    if (hk > 0) {
      const g = ctx.createRadialGradient(CW / 2, BH / 2, BH * 0.35, CW / 2, BH / 2, CW * 0.6);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(255,30,30,${0.45 * hk})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, CW, BH);
    }
    this.drawEdgeArrows(s);
    this.drawBanner(s, now);
    if (!s.over) this.drawStageCard(now);
    this.drawRunSummary(s, now);
    ctx.restore();
    this.drawTop(s, now);
    this.drawPanel(s, now);
  }

  private drawWorld(s: GameState, now: number, pp: { x: number; y: number; walk: number; moving: boolean }): void {
    this.crowd = s.enemies.length;
    const ctx = this.ctx;
    if (this.bg) ctx.drawImage(this.bg, 0, 0);
    // 海の波（見えている所だけ、軽く）
    const x0 = Math.floor(this.cam.x / TS);
    const y0 = Math.floor(this.cam.y / TS);
    ctx.strokeStyle = 'rgba(200,235,255,0.18)';
    ctx.lineWidth = 1.5;
    for (let y = y0; y < y0 + 16 && y < s.H; y++)
      for (let x = x0; x < x0 + 27 && x < s.W; x++) {
        if (s.tiles[y * s.W + x] !== 0) continue;
        const ph = (now / 900 + x * 0.37 + y * 0.61) % 1;
        ctx.beginPath();
        ctx.moveTo(x * TS + 6 + ph * 14, y * TS + 14 + ((x * 7 + y * 3) % 12));
        ctx.lineTo(x * TS + 16 + ph * 14, y * TS + 14 + ((x * 7 + y * 3) % 12));
        ctx.stroke();
      }
    // 環の輪（溜めている間）
    const t = s.tele;
    if (t.state === 'charging') {
      ctx.save();
      const R = TUNE.teleR * TS;
      const inR = Math.hypot(s.player.x - t.x, s.player.y - t.y) <= TUNE.teleR;
      ctx.fillStyle = inR ? 'rgba(120,210,255,0.08)' : 'rgba(255,90,90,0.08)';
      ctx.beginPath();
      ctx.arc(t.x * TS, t.y * TS, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = inR ? 'rgba(150,225,255,0.7)' : 'rgba(255,120,120,0.9)';
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -now / 40;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = t.charge >= 1 ? '#ffe27a' : '#9fe8ff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(t.x * TS, t.y * TS, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t.charge);
      ctx.stroke();
      ctx.restore();
    }
    // 木（後ろから順に、ほかの物と重なるように y 順）
    const items: { y: number; f: () => void }[] = [];
    for (let y = Math.max(0, y0 - 1); y < y0 + 16 && y < s.H; y++)
      for (let x = Math.max(0, x0 - 1); x < x0 + 28 && x < s.W; x++) {
        if (s.tiles[y * s.W + x] === 3) items.push({ y: y + 1, f: () => drawTree(ctx, x * TS, y * TS, TS, x, y, Math.sin(now / 900 + x) * 0.25, 0, 0) });
      }
    items.push({ y: t.y + 0.3, f: () => drawTeleporter(ctx, t.x * TS, t.y * TS, TS * 1.4, t.charge, t.state === 'idle' ? 0 : t.charge >= 1 || t.state === 'done' ? 2 : 1, now) });
    // 箱と値段
    for (const c of s.chests) {
      if (c.opened) {
        items.push({
          y: c.y,
          f: () => {
            ctx.globalAlpha = 0.45;
            drawChest(ctx, c.x * TS, c.y * TS, TS * (c.big ? 1.1 : 0.85), 0);
            ctx.globalAlpha = 1;
          },
        });
        continue;
      }
      const price = c.big ? s.est.bigPrice : s.est.chestPrice;
      const ok = s.player.gold >= price;
      items.push({
        y: c.y,
        f: () => {
          drawShadow(ctx, c.x * TS, c.y * TS + TS * 0.3, TS * 0.7);
          if (c.big) {
            ctx.save();
            ctx.shadowColor = '#b87cff';
            ctx.shadowBlur = 16;
            drawChest(ctx, c.x * TS, c.y * TS, TS * 1.1, now);
            ctx.restore();
          } else drawChest(ctx, c.x * TS, c.y * TS, TS * 0.85, now);
          const near = Math.hypot(c.x - s.player.x, c.y - s.player.y) < 4;
          ctx.font = `bold ${near ? 15 : 12}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#000';
          const label = `¥${price}`;
          ctx.strokeText(label, c.x * TS, c.y * TS - TS * 0.55);
          ctx.fillStyle = ok ? '#7dff9a' : '#ff9a9a';
          ctx.fillText(label, c.x * TS, c.y * TS - TS * 0.55);
          if (near && ok) {
            ctx.font = 'bold 11px sans-serif';
            ctx.fillStyle = '#fff';
            ctx.fillText('E で開ける', c.x * TS, c.y * TS + TS * 0.75);
          }
        },
      });
    }
    // 敵
    const keep: (string | number)[] = ['p'];
    for (const e of s.enemies) {
      keep.push(e.id);
      const ip = this.interp.get(e.id, e.x, e.y, now);
      items.push({ y: ip.y, f: () => this.drawFoe(e, ip, now) });
    }
    this.interp.keep(keep);
    // 自分
    const p = s.player;
    items.push({
      y: pp.y,
      f: () => {
        const cx = pp.x * TS;
        const cy = pp.y * TS;
        drawShadow(ctx, cx, cy + TS * 0.42, TS * 0.6);
        if (p.iframes > 0) {
          ctx.save();
          ctx.globalAlpha = 0.5;
          ctx.strokeStyle = '#cfe9ff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(cx, cy, TS * 0.55, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        const face = Math.cos(p.aim) >= 0 ? 1 : -1;
        drawPlayer(ctx, cx, cy - 4, TS * 1.05, {
          face,
          tool: 'gun',
          walk: pp.moving ? pp.walk : 0,
          swing: clamp01(1 - (now - this.swingT) / 90) * 0.4,
          flash: this.flash.level('p', now, 150),
          idle: now,
          glow: p.dashCd === 0 ? 'rgba(160,220,255,0.25)' : null,
        });
        // 狙いの線
        if (p.firing) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255,240,180,0.35)';
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(p.aim) * TS * 3, cy + Math.sin(p.aim) * TS * 3);
          ctx.stroke();
          ctx.restore();
        }
        hereMarker(ctx, cx, cy + TS * 0.45, TS, now);
      },
    });
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.f();
    // 予兆（上に重ねる）
    for (const e of s.enemies) {
      if (e.wind <= 0) continue;
      if (e.kind === 'boss') {
        const k = 1 - e.wind / 12;
        ctx.save();
        ctx.fillStyle = `rgba(255,40,40,${0.15 + 0.25 * k})`;
        ctx.strokeStyle = 'rgba(255,60,60,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.tx * TS, e.ty * TS, 2.2 * TS, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(e.tx * TS, e.ty * TS, 2.2 * TS * k, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (e.kind === 'spitter') {
        ctx.save();
        ctx.strokeStyle = `rgba(140,230,80,${0.3 + 0.5 * (1 - e.wind / 8)})`;
        ctx.setLineDash([6, 5]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(e.x * TS, e.y * TS);
        const dx = e.tx - e.x;
        const dy = e.ty - e.y;
        const l = Math.hypot(dx, dy) || 1;
        ctx.lineTo(e.x * TS + (dx / l) * Math.min(l + 1.5, 7) * TS, e.y * TS + (dy / l) * Math.min(l + 1.5, 7) * TS);
        ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'brute') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,90,60,0.85)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(e.x * TS, e.y * TS, (KIND.brute.r + 0.75) * TS, 0, Math.PI * 2 * (1 - e.wind / 6));
        ctx.stroke();
        ctx.restore();
      }
    }
    // 弾
    ctx.save();
    ctx.lineCap = 'round';
    for (const b of s.bullets) {
      ctx.strokeStyle = '#fff2a8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x * TS, b.y * TS);
      ctx.lineTo((b.x - b.dx * 0.35) * TS, (b.y - b.dy * 0.35) * TS);
      ctx.stroke();
    }
    ctx.restore();
    for (const sp of s.spits) drawSpit(ctx, sp.x * TS, sp.y * TS, TS * 0.16, sp.dx, sp.dy, now);
    // 爆ぜ・出てくる所・叩きつけの輪
    // 輪の脈: 環から縁まで広がる水色の波
    this.pulses = this.pulses.filter((q) => now - q.t0 < 600);
    for (const q of this.pulses) {
      const k = clamp01((now - q.t0) / 600);
      ctx.save();
      ctx.globalAlpha = 0.55 * (1 - k);
      ctx.strokeStyle = '#9fe8ff';
      ctx.lineWidth = 6 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(q.x, q.y, q.r * (0.25 + 0.75 * k), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.12 * (1 - k);
      ctx.fillStyle = '#9fe8ff';
      ctx.fill();
      ctx.restore();
    }
    this.rings = this.rings.filter((r) => now - r.t0 < 450);
    for (const r of this.rings) {
      const k = clamp01((now - r.t0) / 450); // 描画の now が出来事の時刻より前のことがある
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.4 + 0.6 * easeOutBack(Math.min(1, k * 1.4))), 0, Math.PI * 2);
      ctx.stroke();
      if (r.color === '#ff9a3c') {
        ctx.fillStyle = `rgba(255,170,60,${0.35 * (1 - k)})`;
        ctx.fill();
      }
      ctx.restore();
    }
    // 雷
    this.bolts = this.bolts.filter((b) => now - b.t0 < 180);
    for (const b of this.bolts) {
      ctx.save();
      ctx.strokeStyle = '#bfeeff';
      ctx.shadowColor = '#6fd0ff';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(b.pts[0], b.pts[1]);
      for (let i = 2; i < b.pts.length; i += 2) {
        const mx = (b.pts[i - 2] + b.pts[i]) / 2 + Math.sin(now * 0.3 + i) * 8;
        const my = (b.pts[i - 1] + b.pts[i + 1]) / 2 + Math.cos(now * 0.27 + i) * 8;
        ctx.lineTo(mx, my);
        ctx.lineTo(b.pts[i], b.pts[i + 1]);
      }
      ctx.stroke();
      ctx.restore();
    }
    this.parts.draw(ctx, 0, 0);
    this.floats.draw(ctx, 0, 0);
  }

  private drawFoe(e: Enemy, ip: { x: number; y: number; walk: number; face: number }, now: number): void {
    const ctx = this.ctx;
    const cx = ip.x * TS;
    const cy = ip.y * TS;
    const fl = this.flash.level(e.id, now, 90);
    if (e.spawnT > 0) {
      // 地面が紫に光って出てくる
      const k = 1 - e.spawnT / 20;
      ctx.save();
      ctx.fillStyle = `rgba(190,80,255,${0.25 + 0.3 * Math.sin(now / 60)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 6, TS * 0.45 * (e.kind === 'boss' ? 2 : 1), TS * 0.2 * (e.kind === 'boss' ? 2 : 1), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = clamp01(k);
    }
    const face = ip.face;
    if (e.kind === 'boss') {
      drawShadow(ctx, cx, cy + TS * 0.8, TS * 1.6);
      drawBoss(ctx, cx, cy - TS * 0.2, TS * 2, now, fl, e.wind > 0 ? 1 - e.wind / 12 : 0, e.hp < e.maxHp * 0.5, face);
      // HP の棒
      const w = TS * 2;
      ctx.fillStyle = '#000';
      ctx.fillRect(cx - w / 2, cy - TS * 1.55, w, 7);
      ctx.fillStyle = '#e04848';
      ctx.fillRect(cx - w / 2 + 1, cy - TS * 1.55 + 1, (w - 2) * clamp01(e.hp / e.maxHp), 5);
    } else {
      const kind = e.kind === 'mite' ? 'mite' : e.kind === 'spitter' ? 'leaper' : 'charger';
      // 群れが 60 体を越えると小虫を一回り小さく（重なって見えなくならない）
      const crowdK = e.kind === 'mite' ? Math.max(0.7, 1 - Math.max(0, this.crowd - 60) / 200) : 1;
      const size = e.kind === 'mite' ? TS * 0.72 * crowdK : e.kind === 'spitter' ? TS * 0.9 : TS * 1.25;
      drawShadow(ctx, cx, cy + size * 0.35, size * 0.6);
      drawBug(ctx, cx, cy, size, kind, face, { bob: ip.walk || (now / 400 + e.id * 0.13) % 1, flash: fl, lunge: e.wind > 0 ? 0.5 : 0, t: now });
      if (e.kind !== 'mite' && e.hp < e.maxHp) {
        const w = size * 0.8;
        ctx.fillStyle = '#000';
        ctx.fillRect(cx - w / 2, cy - size * 0.62, w, 4);
        ctx.fillStyle = '#ff7070';
        ctx.fillRect(cx - w / 2, cy - size * 0.62, w * clamp01(e.hp / e.maxHp), 4);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** 終わりに 4 島分の戦績を横に並べる（前の島より何倍倒したか＝前は無理だった相手に手が届いたか） */
  private drawRunSummary(s: GameState, now: number): void {
    if (!s.over || this.endT < 0) return;
    const ctx = this.ctx;
    const k = clamp01((now - this.endT - 600) / 400);
    if (k <= 0) return;
    const cards = s.metrics.stageCards;
    const cols = Math.min(4, cards.length + (s.won ? 0 : 1));
    const cw = 196;
    const gap = 10;
    const w = cols * cw + (cols - 1) * gap + 24;
    const h = 236;
    const x0 = CW / 2 - w / 2;
    const y0 = BH / 2 - h / 2 + 30;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.fillStyle = 'rgba(8,12,20,0.92)';
    ctx.strokeStyle = s.won ? '#ffe27a' : '#ff8a8a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x0, y0, w, h, 12);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = s.won ? '#ffe27a' : '#ff8a8a';
    ctx.fillText(s.won ? '4 つの島の戦績' : `島 ${s.stage + 1} で倒れた——ここまでの戦績`, x0 + 12, y0 + 10);
    const maxK = Math.max(1, ...cards.map((c) => c.kills));
    const mm = (v: number) => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
    for (let i = 0; i < cols; i++) {
      const cx = x0 + 12 + i * (cw + gap);
      const cy = y0 + 38;
      const c = cards[i];
      const at = clamp01((now - this.endT - 600 - i * 250) / 300);
      ctx.globalAlpha = k * at;
      ctx.fillStyle = '#16212c';
      ctx.beginPath();
      ctx.roundRect(cx, cy + (1 - at) * 16, cw, h - 50, 8);
      ctx.fill();
      ctx.font = 'bold 14px sans-serif';
      if (!c) {
        ctx.fillStyle = '#ff8a8a';
        ctx.fillText(`島 ${s.stage + 1}`, cx + 10, cy + 8);
        ctx.font = '12px sans-serif';
        ctx.fillStyle = '#e8eef4';
        ctx.fillText(`倒れた 係数 ×${s.coef.toFixed(2)}`, cx + 10, cy + 32, cw - 20);
        ctx.fillText(s.tele.state === 'charging' ? `溜め ${Math.floor(s.tele.charge * 100)}% の途中` : '起動する前', cx + 10, cy + 52, cw - 20);
        continue;
      }
      ctx.fillStyle = '#ffe27a';
      ctx.fillText(`島 ${c.stage}`, cx + 10, cy + 8);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#e8eef4';
      const lines = [
        `箱 ${c.chests}・起動 ${mm(c.teleSec)}`,
        `起動の係数 ×${c.teleCoef.toFixed(2)}`,
        `溜め ${Math.round(c.chargeSec)} 秒・溶けた ${c.melt}`,
        c.carry ? `持ち越し ¥${c.carry}` : '',
      ].filter(Boolean);
      lines.forEach((l, j) => ctx.fillText(l, cx + 10, cy + 30 + j * 17, cw - 20));
      // 倒した数の棒（4 島で同じ物差し）＋前の島からの倍
      const by = cy + 112;
      ctx.fillStyle = '#9fb0c0';
      ctx.fillText(`倒した ${c.kills}`, cx + 10, by);
      const bw = (cw - 20) * (c.kills / maxK);
      const tot = Math.max(1, c.gun + c.blast + c.bolt + c.ring);
      let bx = cx + 10;
      for (const [v, col] of [[c.gun, '#fff2a8'], [c.blast, '#ff9a3c'], [c.bolt, '#8fe0ff'], [c.ring, '#5fd0c0']] as [number, string][]) {
        const ww = bw * (v / tot);
        ctx.fillStyle = col;
        ctx.fillRect(bx, by + 18, ww, 12);
        bx += ww;
      }
      const prev = cards[i - 1];
      if (prev && prev.kills > 0) {
        const r = c.kills / prev.kills;
        ctx.fillStyle = r >= 1 ? '#7dff9a' : '#ffb347';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(`前の島の ×${r.toFixed(1)}`, cx + 10, by + 36);
      }
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#9fb0c0';
      ctx.fillText(`爆ぜ ${Math.round((c.blast / tot) * 100)}%・雷 ${Math.round((c.bolt / tot) * 100)}%`, cx + 10, by + 54, cw - 20);
    }
    ctx.restore();
  }

  /** 画面の外の環と買える箱の向き */
  private drawEdgeArrows(s: GameState): void {
    const ctx = this.ctx;
    const marks: { x: number; y: number; col: string; label: string }[] = [{ x: s.tele.x, y: s.tele.y, col: s.tele.state === 'charging' ? '#9fe8ff' : '#e0e6ff', label: '環' }];
    for (const c of s.chests) if (!c.opened && s.player.gold >= (c.big ? s.est.bigPrice : s.est.chestPrice)) marks.push({ x: c.x, y: c.y, col: '#7dff9a', label: '箱' });
    for (const m of marks) {
      const sx = m.x * TS - this.cam.x;
      const sy = m.y * TS - this.cam.y;
      if (sx > 0 && sx < CW && sy > 0 && sy < BH) continue;
      const cx = Math.max(22, Math.min(CW - 22, sx));
      const cy = Math.max(22, Math.min(BH - 22, sy));
      const a = Math.atan2(sy - cy, sx - cx);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = m.col;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(10, -6);
      ctx.lineTo(10, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = '#000';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(m.label, cx, cy + 1);
    }
  }

  /** 島を抜けた時の戦績カード（3.2 秒）: 箱・起動の係数と秒・溜め・倒した内訳 */
  private drawStageCard(now: number): void {
    if (!this.card) return;
    const ctx = this.ctx;
    const k = (now - this.card.t0) / 3200;
    if (k >= 1) {
      this.card = null;
      return;
    }
    const c = this.card.c;
    const a = k < 0.1 ? easeOutBack(k / 0.1) : k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
    const w = 420;
    const h = 196;
    const x = CW / 2 - w / 2;
    const y = BH / 2 - h / 2 + 20;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.fillStyle = 'rgba(12,18,28,0.9)';
    ctx.strokeStyle = '#ffe27a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffe27a';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(`島 ${c.stage} の戦績`, x + 16, y + 12);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#e8eef4';
    const mm = (v: number) => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
    ctx.fillText(`箱 ${c.chests} 個・起動 ${mm(c.teleSec)}（係数 ×${c.teleCoef.toFixed(2)}）`, x + 16, y + 44);
    ctx.fillText(`溜め ${Math.round(c.chargeSec)} 秒（輪の中で倒して +${(c.ringKills * TUNE.ringKill).toFixed(0)} 秒分）・溶けた ${c.melt} 体`, x + 16, y + 66);
    // 倒した内訳の棒
    const rows: [string, number, string][] = [
      ['銃', c.gun, '#fff2a8'],
      ['爆ぜ', c.blast, '#ff9a3c'],
      ['雷', c.bolt, '#8fe0ff'],
      ['輪の脈', c.ring, '#5fd0c0'],
    ];
    const tot = Math.max(1, c.gun + c.blast + c.bolt + c.ring);
    rows.forEach(([l, v, col], i) => {
      const ry = y + 94 + i * 22;
      ctx.fillStyle = col;
      ctx.font = '13px sans-serif';
      ctx.fillText(l, x + 16, ry);
      ctx.fillRect(x + 80, ry + 3, 250 * (v / tot), 12);
      ctx.fillStyle = '#e8eef4';
      ctx.fillText(`${v}（${Math.round((v / tot) * 100)}%）`, x + 338, ry);
    });
    ctx.restore();
  }

  private drawBanner(s: GameState, now: number): void {
    const ctx = this.ctx;
    const g = this.banners.get(now, 2200, 6000, s.tick * 100);
    if (!g) return;
    const k = g.k;
    const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    const text = g.b.text + (g.b.n > 1 && g.b.key !== 'open' ? ` ×${g.b.n}` : '');
    ctx.font = 'bold 22px sans-serif';
    const w = Math.min(CW - 40, ctx.measureText(text).width + 48);
    const y = 60 + (1 - Math.min(1, a)) * -20;
    ctx.fillStyle = 'rgba(10,14,22,0.82)';
    ctx.strokeStyle = g.b.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(CW / 2 - w / 2, y - 22, w, 44, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = g.b.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, CW / 2, y, CW - 60);
    ctx.restore();
  }

  private drawTop(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#121a24';
    ctx.fillRect(0, 0, CW, TOP);
    // 難易度の棒（段ごとの色、今の位置に針）
    const bx = 250;
    const bw = 470;
    const maxC = 1 + TIER_NAMES.length * TIER_STEP;
    for (let i = 0; i < TIER_NAMES.length; i++) {
      const x = bx + (bw * i) / TIER_NAMES.length;
      ctx.fillStyle = TIER_COL[i];
      ctx.globalAlpha = i === s.tier ? 1 : 0.45;
      ctx.fillRect(x, 8, bw / TIER_NAMES.length - 2, 16);
    }
    ctx.globalAlpha = 1;
    const nx = bx + bw * clamp01((s.coef - 1) / (maxC - 1));
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(nx, 26);
    ctx.lineTo(nx - 6, 34);
    ctx.lineTo(nx + 6, 34);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(nx - 1, 4, 2, 24);
    ctx.font = 'bold 14px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = TIER_COL[s.tier];
    const tsec = Math.floor(s.tick / 10);
    ctx.fillText(`難易度 ${s.tierName} ×${s.coef.toFixed(2)}`, bx, 46);
    ctx.fillStyle = '#c8d2dc';
    ctx.font = '13px sans-serif';
    ctx.fillText(`次の段まで ${s.est.nextTierSec >= 0 ? s.est.nextTierSec + ' 秒' : '—'}・止まらない時計 ${Math.floor(tsec / 60)}:${String(tsec % 60).padStart(2, '0')}`, bx + 190, 46);
    // 左: 島と HP
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`島 ${s.stage + 1}/${s.stages}`, 12, 18);
    const p = s.player;
    ctx.fillStyle = '#000';
    ctx.fillRect(12, 32, 200, 16);
    ctx.fillStyle = p.hp / p.maxHp < 0.3 ? '#ff5050' : '#4cd964';
    ctx.fillRect(13, 33, 198 * clamp01(p.hp / p.maxHp), 14);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`HP ${Math.max(0, Math.ceil(p.hp))}/${p.maxHp}`, 18, 40);
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = p.dashCd === 0 ? '#9fe8ff' : '#667';
    ctx.fillText(p.dashCd === 0 ? '転がれる' : `転がり ${(p.dashCd / 10).toFixed(1)}s`, 110, 18);
    // 右: お金
    ctx.textAlign = 'right';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(`¥${Math.floor(p.gold)}`, CW - 14, 22);
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#c8d2dc';
    ctx.fillText(`撃破 ${s.metrics.kills}・点 ${s.metrics.score}`, CW - 14, 46);
    // 今いる敵の数（100 を越えると赤）
    const alive = s.enemies.length;
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = alive >= 100 ? '#ff5a5a' : alive >= 50 ? '#ffb347' : '#c8d2dc';
    ctx.fillText(`敵 ${alive} 体`, CW - 120, 22);
    void now;
  }

  private drawPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#101820';
    ctx.fillRect(0, PANEL, CW, CH - PANEL);
    ctx.strokeStyle = '#2a3a4a';
    ctx.beginPath();
    ctx.moveTo(0, PANEL + 0.5);
    ctx.lineTo(CW, PANEL + 0.5);
    ctx.stroke();
    // 拾った物（重なり ×n）
    const p = s.player;
    let x = 12;
    const y = PANEL + 8;
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#9fb0c0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('拾った物', x, y);
    x = 12;
    let any = false;
    for (const id of ALL_ITEMS) {
      const n = p.items[id];
      if (!n) continue;
      any = true;
      drawItemIcon(ctx, x, y + 16, 34, id, n);
      x += 40;
    }
    if (!any) {
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#6b7a88';
      ctx.fillText('まだ無い（箱を開けると同じ物が重なる）', 12, y + 26);
    }
    // カード: 今起動すると
    const cx = 430;
    ctx.fillStyle = '#18242f';
    ctx.strokeStyle = s.tele.state === 'charging' ? '#9fe8ff' : '#3a4f63';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx, y, 380, 64, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8eef4';
    ctx.font = 'bold 13px sans-serif';
    const opened = s.chests.filter((c) => c.opened).length;
    if (s.tele.state === 'idle') {
      ctx.fillText(`箱 ¥${s.est.chestPrice}・大箱 ¥${s.est.bigPrice}（この島で ${opened}/${s.chests.length}、1 つ開けるごとに +${Math.round(TUNE.escal * 100)}%）`, cx + 8, y + 6, 364);
      ctx.fillStyle = '#9fe8ff';
      const up = s.est.mulNext > s.est.mulNow;
      ctx.fillText(`今起動すると: ぬし HP ${s.est.bossHp}・溜めの敵 ×${s.est.mulNow.toFixed(2)}${up && s.est.nextTierSec >= 0 ? `（${s.est.nextTierSec} 秒後に ×${s.est.mulNext.toFixed(2)}）` : ''}`, cx + 8, y + 26, 364);
      ctx.fillStyle = up && s.est.nextTierSec >= 0 && s.est.nextTierSec <= 15 ? '#ffb347' : '#c8d2dc';
      ctx.font = '12px sans-serif';
      ctx.fillText(`1 分待つと: ぬし HP +${s.est.wait1Boss}・箱 +${s.est.wait1Chest}%｜起動すると倍率は ×${s.est.mulNow.toFixed(2)} で止まる${s.est.carryNow > 0 ? `・¥${s.est.carryNow} 持ち越し` : ''}`, cx + 8, y + 46, 364);
    } else {
      const boss = s.enemies.find((e) => e.id === s.tele.bossId);
      ctx.fillText(`溜め ${Math.floor(s.tele.charge * 100)}%（輪の中に居る間・輪の中で倒すと +${TUNE.ringKill} 秒）`, cx + 8, y + 6, 364);
      ctx.fillStyle = '#ff9a9a';
      ctx.fillText(boss ? `ぬし HP ${Math.ceil(boss.hp)}/${boss.maxHp}・溜めの敵 ×${s.tele.mul.toFixed(2)}` : `ぬしは倒れた → 残りの溜めは ×${TUNE.bossFast} の速さ`, cx + 8, y + 26, 364);
      ctx.fillStyle = '#c8d2dc';
      ctx.font = '12px sans-serif';
      ctx.fillText(`輪の脈: ${TUNE.pulseSec} 秒ごとに輪の中の敵へ最大 HP の ${Math.round(TUNE.pulsePct * 100)}%${s.tele.rise === 0 && TUNE.carry > 0 && s.stage + 1 < s.stages ? '（段の前に起動＝お金を持ち越す）' : '（お金は島に置いていく）'}`, cx + 8, y + 46, 364);
    }
    // 倒した内訳（銃・爆ぜ・雷）
    const tx = 822;
    const tot = Math.max(1, this.tally.gun + this.tally.blast + this.tally.bolt + this.tally.ring);
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#9fb0c0';
    ctx.fillText('倒した内訳', tx, y);
    const rows: [string, number, string][] = [
      ['銃', this.tally.gun, '#fff2a8'],
      ['爆ぜ', this.tally.blast, '#ff9a3c'],
      ['雷', this.tally.bolt, '#8fe0ff'],
      ['輪', this.tally.ring, '#5fd0c0'],
    ];
    rows.forEach(([l, v, c], i) => {
      const ry = y + 16 + i * 13;
      ctx.fillStyle = c;
      ctx.fillRect(tx + 34, ry + 2, 110 * (v / tot), 10);
      ctx.font = '12px sans-serif';
      ctx.fillText(`${l}`, tx, ry);
      ctx.fillStyle = '#e8eef4';
      ctx.fillText(`${v}`, tx + 150, ry);
    });
    // 凡例
    const L: LegendItem[] = [
      { label: '自分', draw: (c, lx, ly, sz) => drawPlayer(c, lx + sz / 2, ly + sz / 2, sz, { tool: 'gun' }) },
      { label: '小虫（群れ）', draw: (c, lx, ly, sz) => drawBug(c, lx + sz / 2, ly + sz / 2, sz * 0.9, 'mite', 1) },
      { label: '唾吐き', draw: (c, lx, ly, sz) => drawBug(c, lx + sz / 2, ly + sz / 2, sz, 'leaper', 1) },
      { label: '甲虫', draw: (c, lx, ly, sz) => drawBug(c, lx + sz / 2, ly + sz / 2, sz, 'charger', 1) },
      { label: 'ぬし', draw: (c, lx, ly, sz) => drawBoss(c, lx + sz / 2, ly + sz / 2, sz, now, 0, 0, false, 1) },
      { label: '箱', draw: (c, lx, ly, sz) => drawChest(c, lx + sz / 2, ly + sz / 2, sz * 0.9) },
      { label: '大箱（紫）', draw: (c, lx, ly, sz) => drawItemIcon(c, lx, ly, sz, 'fork') },
      { label: '転送の環', draw: (c, lx, ly, sz) => drawTeleporter(c, lx + sz / 2, ly + sz * 0.7, sz * 0.6, 0.5, 1, now) },
      { label: '草地', draw: (c, lx, ly, sz) => tileGrass(c, lx, ly, sz, 1, 1) },
      { label: '砂浜', draw: (c, lx, ly, sz) => tileSand(c, lx, ly, sz, 1, 1) },
      { label: '岩', draw: (c, lx, ly, sz) => drawSmallRock(c, lx, ly, sz, 2, 3) },
      { label: '木', draw: (c, lx, ly, sz) => drawTree(c, lx, ly, sz, 2, 3) },
      { label: '海', draw: (c, lx, ly, sz) => tileSea(c, lx, ly, sz, 1, 1) },
    ];
    drawLegend(ctx, 12, PANEL + 84, 22, L, CW - 24);
    // 拾った物の説明（今持っている物だけ、小さく）
    const held = ALL_ITEMS.filter((id) => p.items[id] > 0) as ItemId[];
    if (held.length) {
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#8fa0b0';
      ctx.textAlign = 'left';
      ctx.fillText(held.map((id) => `${ITEM_NAME[id]}: ${ITEM_DESC[id]}`).join('　'), 12, CH - 16, CW - 24);
    }
  }
}
