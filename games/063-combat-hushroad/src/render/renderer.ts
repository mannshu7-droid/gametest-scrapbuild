/**
 * 063-combat-hushroad の描画。横に長い一本道をカメラが追う（自分は画面の左 38%）。
 * 上: HUD（HP・弾・キット・鳴り玉・区間の地図）。中: 道（上下の壁に物置の扉）。下: 指揮者の気配の札と凡例。
 * 描画は毎フレーム（startLoop）、ロジックは 10tps。出来事は consume(state) で拾う。
 */
import type { CacheKind, Enemy, GameState, Phase } from '../core/types';
import { TUNE } from '../core/game';
import { H } from '../core/types';
import { drawEnemy, drawLegend, drawPlayer, drawShadow, hash01, shade, tileFloor, tileRock } from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, glowFrame, hereMarker } from './juice';

const TS = 56; // 1マス
const W = 1280;
const HUD_H = 70;
const ROAD_Y = HUD_H;
const ROAD_H = H * TS; // 392
const CARD_Y = ROAD_Y + ROAD_H;
const CARD_H = 118;
const HGT = CARD_Y + CARD_H;
const VIEW_TILES = W / TS;

const PHASE_NAME: Record<Phase, string> = { build: 'ビルドアップ', peak: 'ピーク（出現が止まった）', relax: '静けさ', safe: '安全部屋' };
const PHASE_COLOR: Record<Phase, string> = { build: '#ffb347', peak: '#ff4d5e', relax: '#7fe0ff', safe: '#7dff9a' };
const KIND_NAME: Record<CacheKind, string> = { ammo: '弾', med: 'キット', bomb: '鳴り玉' };
const ZOMBIE = '#7f9a6b';

/** 救急キットの印（白い箱に赤十字） */
export function drawMedIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.save();
  ctx.fillStyle = '#f4f1ea';
  ctx.strokeStyle = '#5a1018';
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath();
  ctx.roundRect(cx - s * 0.4, cy - s * 0.3, s * 0.8, s * 0.6, s * 0.08);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#e0283a';
  ctx.fillRect(cx - s * 0.08, cy - s * 0.22, s * 0.16, s * 0.44);
  ctx.fillRect(cx - s * 0.22, cy - s * 0.08, s * 0.44, s * 0.16);
  ctx.restore();
}

/** 弾の箱（オリーブの箱に弾が3本） */
export function drawAmmoIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.save();
  ctx.fillStyle = '#5d6b34';
  ctx.strokeStyle = '#1d220f';
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath();
  ctx.roundRect(cx - s * 0.42, cy - s * 0.05, s * 0.84, s * 0.38, s * 0.05);
  ctx.fill();
  ctx.stroke();
  for (let i = -1; i <= 1; i++) {
    const x = cx + i * s * 0.22;
    ctx.fillStyle = '#d9a441';
    ctx.fillRect(x - s * 0.06, cy - s * 0.32, s * 0.12, s * 0.3);
    ctx.fillStyle = '#b87333';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.06, cy - s * 0.32);
    ctx.lineTo(x, cy - s * 0.44);
    ctx.lineTo(x + s * 0.06, cy - s * 0.32);
    ctx.fill();
  }
  ctx.fillStyle = '#e8e2c0';
  ctx.font = `bold ${Math.round(s * 0.22)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AMMO', cx, cy + s * 0.14);
  ctx.restore();
}

/** v0.3.0: 落ちた弾（弾倉 1 本＋金色の光）。物置の弾の箱（オリーブの箱）と形で見分ける */
export function drawDropIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t = 0): void {
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(t / 180);
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.9);
  g.addColorStop(0, `rgba(255,214,90,${0.35 + 0.25 * pulse})`);
  g.addColorStop(1, 'rgba(255,214,90,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.9, 0, Math.PI * 2);
  ctx.fill();
  // 弾倉（少し曲がった黒い板）
  ctx.translate(cx, cy);
  ctx.rotate(-0.35);
  ctx.fillStyle = '#2b2f36';
  ctx.strokeStyle = '#0d0f12';
  ctx.lineWidth = Math.max(1, s * 0.07);
  ctx.beginPath();
  ctx.moveTo(-s * 0.18, -s * 0.28);
  ctx.lineTo(s * 0.18, -s * 0.28);
  ctx.quadraticCurveTo(s * 0.26, s * 0.1, s * 0.3, s * 0.42);
  ctx.lineTo(-s * 0.06, s * 0.42);
  ctx.quadraticCurveTo(-s * 0.12, s * 0.1, -s * 0.18, -s * 0.28);
  ctx.fill();
  ctx.stroke();
  // 上に覗く金色の弾
  ctx.fillStyle = '#ffd65a';
  ctx.beginPath();
  ctx.moveTo(-s * 0.1, -s * 0.28);
  ctx.lineTo(-s * 0.1, -s * 0.4);
  ctx.quadraticCurveTo(0, -s * 0.56, s * 0.1, -s * 0.4);
  ctx.lineTo(s * 0.1, -s * 0.28);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillRect(-s * 0.05, -s * 0.44, s * 0.04, s * 0.12);
  // 金の縁取りの帯
  ctx.fillStyle = '#c99a2e';
  ctx.fillRect(-s * 0.12, s * 0.02, s * 0.3, s * 0.07);
  ctx.restore();
}

/** 鳴り玉（赤い缶に鈴と点滅の灯）。lit で灯が点く。rings で音の輪 */
export function drawBombIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, lit = false, t = 0, rings = 0): void {
  ctx.save();
  if (rings > 0) {
    for (let i = 0; i < 3; i++) {
      const k = ((t / 600 + i / 3) % 1);
      ctx.strokeStyle = `rgba(255,220,120,${(1 - k) * 0.55 * rings})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, s * (0.4 + k * 2.4), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#b8323a';
  ctx.strokeStyle = '#3a0c10';
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath();
  ctx.roundRect(cx - s * 0.18, cy - s * 0.3, s * 0.36, s * 0.6, s * 0.08);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8d8d8';
  ctx.fillRect(cx - s * 0.2, cy - s * 0.12, s * 0.4, s * 0.06);
  ctx.fillRect(cx - s * 0.2, cy + s * 0.08, s * 0.4, s * 0.06);
  const on = lit && Math.sin(t / 90) > 0;
  ctx.fillStyle = on ? '#fff26a' : '#6a5a20';
  ctx.beginPath();
  ctx.arc(cx, cy - s * 0.36, s * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawKindIcon(ctx: CanvasRenderingContext2D, kind: CacheKind, cx: number, cy: number, s: number, t = 0): void {
  if (kind === 'med') drawMedIcon(ctx, cx, cy, s);
  else if (kind === 'ammo') drawAmmoIcon(ctx, cx, cy, s);
  else drawBombIcon(ctx, cx, cy, s, false, t);
}

/** 壁の物置の扉（top＝上の壁）。prog 0〜1 で扉が開いていく。relax は青い光の縁（静けさの間だけ開く） */
function drawCacheDoor(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, top: boolean, kind: CacheKind, taken: boolean, prog: number, relax: boolean, t: number, left = 0): void {
  ctx.save();
  const dx = x + s * 0.14;
  const dw = s * 0.72;
  const dy = top ? y + s * 0.08 : y + s * 0.2;
  const dh = s * 0.72;
  // 枠
  ctx.fillStyle = '#2a2622';
  ctx.fillRect(dx - 3, dy - 3, dw + 6, dh + 6);
  // 中（開いていると暗い部屋）
  ctx.fillStyle = '#0d0b0a';
  ctx.fillRect(dx, dy, dw, dh);
  const open = taken ? 1 : prog;
  // 扉の板（開くほど横へ縮む）
  const pw = dw * (1 - open * 0.85);
  ctx.fillStyle = relax ? '#3d6a80' : '#6a4a2e';
  ctx.fillRect(dx, dy, pw, dh);
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(dx, dy + (dh * i) / 3);
    ctx.lineTo(dx + pw, dy + (dh * i) / 3);
    ctx.stroke();
  }
  if (pw > 6) {
    ctx.fillStyle = '#d8b25a';
    ctx.beginPath();
    ctx.arc(dx + pw - 5, dy + dh / 2, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!taken) {
    // 中身の印（扉の上に見えている）
    const iy = top ? y + s * 0.92 : y - s * 0.02;
    const bob = Math.sin(t / 300 + x) * 2;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.roundRect(x + s * 0.12, iy - s * 0.22 + bob, s * 0.76, s * 0.44, 6);
    ctx.fill();
    drawKindIcon(ctx, kind, x + s / 2, iy + bob, s * 0.42, t);
    if (relax) {
      glowFrame(ctx, dx - 4, dy - 4, dw + 8, dh + 8, '#7fe0ff', 0.5 + 0.5 * Math.sin(t / 200));
      if (left > 0) {
        ctx.fillStyle = '#bff2ff';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${Math.ceil(left)}秒`, x + s / 2, top ? dy + dh / 2 + 4 : dy + dh / 2 + 4);
      }
    }
    if (prog > 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(dx, top ? dy + dh + 4 : dy - 9, dw, 5);
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(dx, top ? dy + dh + 4 : dy - 9, dw * prog, 5);
    }
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('空', dx + dw / 2, dy + dh / 2 + 4);
  }
  ctx.restore();
}

/** 安全部屋の扉（緑の灯の鉄扉） */
function drawSafeDoor(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, t: number): void {
  ctx.save();
  ctx.fillStyle = '#263a2c';
  ctx.fillRect(x, y, TS * 0.5, h);
  ctx.strokeStyle = '#7dff9a';
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, TS * 0.5, h);
  ctx.fillStyle = `rgba(125,255,154,${0.5 + 0.3 * Math.sin(t / 300)})`;
  ctx.beginPath();
  ctx.arc(x + TS * 0.25, y + 18, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d8ffe0';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.save();
  ctx.translate(x + TS * 0.25, y + h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('安全部屋 SAFE', 0, 5);
  ctx.restore();
  ctx.restore();
}

function fmtSec(ticks: number): string {
  return `${Math.max(0, Math.ceil(ticks / 10))}秒`;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(100, 3);
  private cam = new SmoothValue(6, 30);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private tracers: { x1: number; y1: number; x2: number; y2: number; t0: number }[] = [];
  private hurtT = -1e9;
  private shoveT = -1e9;
  private fireT = -1e9;
  /** v0.3.0: 赤い線を越えた瞬間（一瞬止める・閃光） */
  private crossT = -1e9;
  private lastPhase: Phase = 'build';
  private camX = 0;
  /** 最後の山場の戦績（帯の下に少し残す） */
  private lastSurvived: { dmg: number; kills: number; secs: number; gun: number; shove: number; bomb: number; t0: number } | null = null;
  hover: { x: number; y: number } | null = null;
  private get peakAt(): number {
    return TUNE.peakAt;
  }
  private get crescAt(): number {
    return TUNE.crescAt;
  }
  private get relaxTail(): number {
    return TUNE.relaxTail;
  }
  private get mobGrow(): number {
    return TUNE.mobGrow;
  }

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = HGT;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.tracers = [];
    this.cam = new SmoothValue(6, 30);
    this.lastSurvived = null;
  }

  /** ワールド（マス）→ 画面 px */
  private sx(x: number): number {
    return (x - this.camX) * TS;
  }
  private sy(y: number): number {
    return ROAD_Y + y * TS;
  }

  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: px / TS + this.camX, y: (py - ROAD_Y) / TS };
  }

  /** 1tick 分の出来事を拾う */
  consume(s: GameState): void {
    const now = performance.now();
    const ev = s.events;
    // 粒子と数字はワールドの px（カメラで動く）
    const P = (x: number, y: number) => ({ x: x * TS, y: this.sy(y) });
    for (const sh of ev.shots) {
      this.tracers.push({ x1: sh.x1, y1: sh.y1, x2: sh.x2, y2: sh.y2, t0: now });
      this.fireT = now;
      const m = P(sh.x1 + Math.sign(sh.x2 - sh.x1) * 0.45, sh.y1 - 0.05);
      this.parts.emit(m.x, m.y, { count: 3, colors: ['#fff2a0', '#ffb347'], speed: [40, 120], life: [0.05, 0.12], size: [2, 4], shape: 'spark', angle: sh.x2 > sh.x1 ? 0 : Math.PI, spread: 0.5 });
    }
    if (this.tracers.length > 30) this.tracers.splice(0, this.tracers.length - 30);
    for (const h of ev.hits) {
      const q = P(h.x, h.y - 0.3);
      this.flash.hit(h.id, now, 110);
      this.parts.emit(q.x, q.y, { count: 4, colors: ['#c9f27a', '#7a9a40', '#fff'], speed: [40, 140], life: [0.15, 0.35], size: [2, 4], gravity: 300 });
    }
    for (const k of ev.kills) {
      const q = P(k.x, k.y - 0.3);
      const big = k.kind === 'brute';
      this.parts.emit(q.x, q.y, { count: big ? 34 : 12, colors: ['#5c7a44', '#9bbf6a', '#3b4a2a', '#c0392b'], speed: [60, big ? 320 : 200], life: [0.3, 0.8], size: [2, big ? 7 : 5], gravity: 420, floor: q.y + 24 });
      if (big) {
        this.floats.add(q.x, q.y - 30, '大男 撃破！', '#ffd84a', 22, 1.4);
        this.shake.add(0.45);
      } else this.floats.addMerge(q.x, q.y - 16, '撃破', '#e8f5c8', 13, 0.7, 90);
    }
    for (const h of ev.hurt) {
      this.hurtT = now;
      this.flash.hit('me', now, 160);
      this.shake.add(h.by === 'brute' ? 0.55 : 0.18);
      const q = P(h.x, h.y - 0.9);
      this.floats.addSum(q.x, q.y, 'hurt', h.dmg, '#ff6b6b', 15, 0.8, 60, (v) => `-${Math.round(v)}`);
      this.parts.emit(q.x, q.y + 20, { count: 6, colors: ['#c0392b', '#ff6b6b'], speed: [40, 160], life: [0.2, 0.5], size: [2, 4], gravity: 380 });
    }
    for (const b of ev.booms) {
      const q = P(b.x, b.y);
      this.parts.emit(q.x, q.y, { count: 60, colors: ['#fff2a0', '#ffb347', '#ff5a2a', '#5a4a40'], speed: [80, 420], life: [0.3, 0.9], size: [3, 8], gravity: 120, drag: 2 });
      this.parts.emit(q.x, q.y, { count: 1, colors: ['#ffd27a'], speed: [0, 0], life: [0.45, 0.45], size: [TS * 3, TS * 3], shape: 'ring' });
      this.parts.emit(q.x, q.y, { count: 14, colors: ['#4a4038', '#6a5a50'], speed: [20, 90], life: [0.8, 1.6], size: [10, 22], shape: 'smoke', gravity: -30 });
      this.shake.add(0.7);
      if (b.kills > 0) this.floats.add(q.x, q.y - 50, `鳴り玉 ${b.kills}体まとめて！`, '#ffd84a', b.kills >= 6 ? 26 : 20, 1.5);
    }
    for (const o of ev.opened) {
      const q = P(o.x + 0.5, o.y === 0 ? 1 : 5.6);
      this.parts.emit(q.x, q.y, { count: 14, colors: ['#ffe27a', '#fff'], speed: [40, 160], life: [0.3, 0.7], size: [2, 4], shape: 'spark' });
      this.floats.add(q.x, q.y - 20, o.gain > 0 ? `+${o.kind === 'ammo' ? o.gain + '発' : KIND_NAME[o.kind]}` : `${KIND_NAME[o.kind]}は満杯`, o.gain > 0 ? '#ffe27a' : '#aaa', 17, 1.1);
    }
    for (const c of ev.closed) {
      const q = P(c.x + 0.5, c.y === 0 ? 0.6 : 6.2);
      this.parts.emit(q.x, q.y, { count: 8, colors: ['#7fe0ff', '#3d6a80'], speed: [20, 60], life: [0.4, 0.8], size: [3, 6], shape: 'smoke' });
      this.floats.add(q.x, q.y, '閉まった', '#7fe0ff', 13, 0.9);
    }
    if (ev.healed > 0) {
      const q = P(s.player.x, s.player.y - 1);
      this.floats.add(q.x, q.y - 10, `+${ev.healed} HP`, '#7dff9a', 20, 1.2);
      this.parts.emit(q.x, q.y + 20, { count: 16, colors: ['#7dff9a', '#fff'], speed: [20, 90], life: [0.4, 0.9], size: [2, 4], gravity: -60 });
    }
    if (ev.shove) {
      this.shoveT = now;
      const q = P(s.player.x + s.player.face * 0.8, s.player.y - 0.4);
      this.parts.emit(q.x, q.y, { count: 6, colors: ['#ffffff', '#cfd6e0'], speed: [60, 160], life: [0.1, 0.25], size: [2, 3], shape: 'spark', angle: s.player.face > 0 ? 0 : Math.PI, spread: 1 });
    }
    if (ev.reload) this.floats.add(s.player.x * TS, this.sy(s.player.y) - 64, '弾込め', '#cfd6e0', 12, 0.8);
    if (ev.mobWarn) this.banners.push('遠吠え — 群れが来る（3秒）', '#ffb347', 'mobwarn', now, s.tick * 100);
    if (ev.mob) {
      const where = ev.mob.side === 'back' ? '後ろから' : ev.mob.side === 'front' ? '前から' : '前と後ろから';
      if (ev.mob.cresc) {
        this.banners.push(`最後の大きな群れ ${ev.mob.size}体 ${where}！ 凌げば静けさ`, '#ff4d5e', 'mob', now, s.tick * 100);
        this.shake.add(0.6);
      } else {
        this.banners.push(`群れ ${ev.mob.size}体 ${where}！${ev.mob.ambush ? '（探している所を不意打ち）' : ''}`, '#ff8a3d', 'mob', now, s.tick * 100);
        this.shake.add(0.25);
      }
    }
    if (ev.crossed) {
      // 溜めの解放: 赤い線が砕ける・一瞬止まる・白赤の閃光
      const lx = ev.crossed.x;
      for (let k = 0; k < 5; k++) {
        const q = P(lx, 1 + k);
        this.parts.emit(q.x, q.y, { count: 10, colors: ['#ff4650', '#ffb0b6', '#ffffff'], speed: [80, 320], life: [0.35, 0.9], size: [3, 7], gravity: 260, drag: 1.5 });
      }
      const c0 = P(lx, 3);
      this.parts.emit(c0.x, c0.y, { count: 1, colors: ['#ff4d5e'], speed: [0, 0], life: [0.5, 0.5], size: [TS * 6, TS * 6], shape: 'ring' });
      this.crossT = now;
      this.shake.add(0.85);
      this.banners.push('来るぞ！ 線を越えた — 最後の大きな群れ', '#ff4d5e', 'cross', now, s.tick * 100);
    }
    if (ev.tail > 0) {
      this.banners.push(`静けさに立ち止まった — 後ろから ${ev.tail}体が追いつく`, '#ff9a7a', 'tail', now, s.tick * 100);
      this.shake.add(0.2);
    }
    if (ev.crescWarn) this.banners.push('指揮者が息をひそめた — 赤い線を越えると最後の大きな群れ', '#ff6b6b', 'cresc', now, s.tick * 100);
    if (ev.searchLost) this.floats.add(s.player.x * TS, this.sy(s.player.y) - 64, '探し直し', '#ffb347', 13, 0.9);
    for (const pk of ev.picked) {
      const q = P(pk.x, pk.y);
      this.floats.add(q.x, q.y - 20, `+${pk.ammo} 弾`, '#e8d27a', 14, 0.9);
      this.parts.emit(q.x, q.y, { count: 6, colors: ['#d9a441', '#fff2b0'], speed: [30, 90], life: [0.2, 0.5], size: [2, 3], gravity: 80 });
    }
    if (ev.phase && ev.phase !== this.lastPhase) {
      if (ev.phase === 'peak') this.banners.push('ピーク — これが最後。片付ければ静けさ', '#ff4d5e', 'peak', now, s.tick * 100);
      if (ev.phase === 'build' && this.lastPhase === 'relax') this.banners.push('気配が戻る — ビルドアップ', '#ffb347', 'build', now, s.tick * 100);
      if (ev.phase === 'safe') this.banners.push(`安全部屋 ${s.metrics.chapters}/${s.chapters} — 弾とキットを補給`, '#7dff9a', 'safe', now, s.tick * 100);
      this.lastPhase = ev.phase;
    }
    if (ev.survived) {
      const sv = ev.survived;
      this.banners.push(`凌いだ！ 銃 ${sv.gun}・押し返し ${sv.shove}・鳴り玉 ${sv.bomb} 体 ／ 傷 ${sv.dmg}・${sv.secs}秒`, '#7fe0ff', 'survived', now, s.tick * 100);
      this.banners.push(`静けさ ${s.director.relaxLen / 10}秒 — 進むか、物置を開けるか`, '#bff2ff', 'relax', now, s.tick * 100);
      this.lastSurvived = { ...ev.survived, t0: now };
    }
    if (ev.chapter !== null) {
      this.parts.clear();
      this.tracers = [];
      this.banners.push(`区間 ${ev.chapter + 1}/${s.chapters} — 次の安全部屋へ`, '#ffffff', 'chapter', now, s.tick * 100);
    }
    if (s.over) this.banners.push(s.won ? `脱出！ 4区間を抜けた` : `倒れた — 区間 ${s.chapter + 1}`, s.won ? '#7dff9a' : '#ff4d5e', 'end', now, s.tick * 100);
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    const p = s.player;
    // 赤い線を越えた直後の 140ms は粒と文字を止める（ヒットストップ）
    const stop = now - this.crossT < 140;
    const pdt = stop ? 0 : dt;
    this.parts.update(pdt);
    this.floats.update(pdt);
    this.shake.update(dt);
    const me = this.interp.get('me', p.x, p.y, now);
    // カメラ: 自分が画面の左 38%（後ろから来る群れも見える）
    const target = Math.max(0, Math.min(s.len - VIEW_TILES + 0.5, me.x - VIEW_TILES * 0.38));
    this.camX = this.cam.update(target, dt);
    const off = this.shake.offset(now, 9);
    ctx.save();
    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(0, 0, W, HGT);
    ctx.translate(off.x, off.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, ROAD_Y, W, ROAD_H);
    ctx.clip();
    this.drawRoad(s, now);
    this.drawWorld(s, now, me);
    // 暗さ: ビルドアップとピークは暗い（自分の懐中電灯だけ）。静けさは明るい
    const ph = s.director.phase;
    const dark = ph === 'relax' ? 0.18 : ph === 'safe' ? 0.05 : ph === 'peak' ? 0.5 : 0.4;
    const spots = [
      { x: this.sx(me.x) + p.face * TS * 2.4, y: this.sy(me.y), r: TS * 4.2, power: 0.95 },
      { x: this.sx(me.x), y: this.sy(me.y) - TS * 0.4, r: TS * 2.2, power: 1 },
      ...s.bombsLive.map((b) => ({ x: this.sx(b.x), y: this.sy(b.y), r: TS * 2.6, power: 0.8, flicker: 0.4 })),
    ];
    this.light.draw(ctx, 0, ROAD_Y, W, ROAD_H, dark, ph === 'peak' ? '#1a0508' : '#05070c', spots.map((q) => ({ ...q, y: q.y - ROAD_Y })), now);
    // 被弾の赤い縁
    const hk = clamp01(1 - (now - this.hurtT) / 450);
    if (hk > 0 || p.hp < 35) {
      const low = p.hp < 35 ? 0.25 + 0.15 * Math.sin(now / 200) : 0;
      const k = Math.max(hk * 0.6, low);
      const g = ctx.createRadialGradient(W / 2, ROAD_Y + ROAD_H / 2, ROAD_H * 0.45, W / 2, ROAD_Y + ROAD_H / 2, W * 0.62);
      g.addColorStop(0, 'rgba(200,20,30,0)');
      g.addColorStop(1, `rgba(200,20,30,${k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, ROAD_Y, W, ROAD_H);
    }
    this.parts.draw(ctx, this.camX * TS, 0);
    this.floats.draw(ctx, this.camX * TS, 0);
    const xk = clamp01(1 - (now - this.crossT) / 420);
    if (xk > 0) {
      ctx.fillStyle = stop ? `rgba(255,240,240,${0.55 * xk})` : `rgba(255,40,60,${0.32 * xk})`;
      ctx.fillRect(0, ROAD_Y, W, ROAD_H);
    }
    ctx.restore();
    this.drawHud(s, now);
    this.drawCard(s, now);
    this.drawBanner(s, now);
    if (s.over) this.drawEnd(s);
    ctx.restore();
  }

  private drawRoad(s: GameState, now: number): void {
    const ctx = this.ctx;
    const x0 = Math.floor(this.camX) - 1;
    const x1 = Math.ceil(this.camX + VIEW_TILES) + 1;
    const safeX = s.len - 6;
    for (let tx = x0; tx <= x1; tx++) {
      if (tx < 0 || tx > s.len) continue;
      const px = this.sx(tx);
      for (let ty = 0; ty < H; ty++) {
        const py = this.sy(ty);
        if (ty === 0 || ty === H - 1) {
          tileRock(ctx, px, py, TS, tx, ty, '#5b4f4a');
          // レンガの目地
          ctx.strokeStyle = 'rgba(0,0,0,0.25)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, py + TS / 2);
          ctx.lineTo(px + TS, py + TS / 2);
          ctx.stroke();
        } else if (tx >= safeX) {
          tileFloor(ctx, px, py, TS, tx, ty);
          ctx.fillStyle = 'rgba(80,200,120,0.12)';
          ctx.fillRect(px, py, TS, TS);
        } else {
          // アスファルト（ひびと白線）
          const v = hash01(tx, ty, 3);
          ctx.fillStyle = shade('#3a3d44', (v - 0.5) * 0.12);
          ctx.fillRect(px, py, TS, TS);
          if (hash01(tx, ty, 9) < 0.12) {
            ctx.strokeStyle = 'rgba(0,0,0,0.35)';
            ctx.beginPath();
            ctx.moveTo(px + TS * v, py + 4);
            ctx.lineTo(px + TS * 0.5, py + TS * 0.5);
            ctx.lineTo(px + TS * (1 - v), py + TS - 4);
            ctx.stroke();
          }
          if (ty === 3 && tx % 3 === 0) {
            ctx.fillStyle = 'rgba(230,220,160,0.35)';
            ctx.fillRect(px + 6, py + TS / 2 - 2, TS - 12, 4);
          }
        }
      }
      // 壁ぎわの飾り（ゴミ・車輪止め）
      if (tx < safeX && hash01(tx, 0, 21) < 0.08) {
        ctx.fillStyle = '#26282c';
        ctx.fillRect(this.sx(tx) + 8, this.sy(1) + 2, TS * 0.6, 8);
      }
      if (tx < safeX && hash01(tx, 6, 22) < 0.07) {
        ctx.fillStyle = '#4a3020';
        ctx.fillRect(this.sx(tx) + 10, this.sy(6) - 12, TS * 0.5, 10);
      }
    }
    // 区間の始まりの安全部屋（出てきた所）
    if (this.camX < 6) {
      ctx.fillStyle = 'rgba(80,200,120,0.10)';
      ctx.fillRect(this.sx(0), this.sy(1), TS * 1.5, TS * 5);
    }
    // 安全部屋
    if (safeX - this.camX < VIEW_TILES + 1) drawSafeDoor(ctx, this.sx(safeX) - TS * 0.25, this.sy(1), TS * 5, now);
  }

  private drawWorld(s: GameState, now: number, me: { x: number; y: number; walk: number; moving: boolean; face: number }): void {
    const ctx = this.ctx;
    const p = s.player;
    const d = s.director;
    const vis = (x: number) => x > this.camX - 2 && x < this.camX + VIEW_TILES + 2;
    // 物置
    const near = s.caches.find((c) => !c.taken && Math.abs(c.x - p.x) <= 1.2 && Math.abs(c.y - p.y) <= 1.6);
    for (const c of s.caches) {
      if (!vis(c.x)) continue;
      const left = c.relax ? (s.flat ? 0 : d.relaxLeft / 10) : 0;
      drawCacheDoor(ctx, this.sx(c.x), this.sy(c.y), TS, c.y === 0, c.kind, c.taken, c.prog / 25, c.relax, now, left);
      if (c === near && !s.over) {
        ctx.fillStyle = '#ffe27a';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('E: 探す', this.sx(c.x + 0.5), c.y === 0 ? this.sy(1.9) : this.sy(5.1));
      }
    }
    // 赤い線（越えると最後の大きな群れ）
    if (d.crescIn > 0 && d.crescX > 0 && vis(d.crescX)) {
      const lx = this.sx(d.crescX);
      const pulse = 0.55 + 0.45 * Math.sin(now / 160);
      ctx.save();
      ctx.fillStyle = `rgba(255,40,60,${0.10 + 0.08 * pulse})`;
      ctx.fillRect(lx, this.sy(0.5), TS * 1.2, TS * 5);
      ctx.strokeStyle = `rgba(255,70,80,${0.6 + 0.4 * pulse})`;
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(lx, this.sy(0.5));
      ctx.lineTo(lx, this.sy(5.5));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffd0d4';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      const sideTxt = d.nextSide === 'back' ? '後ろから' : d.nextSide === 'front' ? '前から' : '前後から';
      ctx.fillText(`ここを越えると 最後の大きな群れ（${sideTxt}）`, lx, this.sy(0.5) - 6);
      ctx.restore();
    }
    // 落ちた弾
    for (const dr of s.drops) {
      if (!vis(dr.x)) continue;
      if (dr.life < 30 && Math.floor(now / 100) % 2 === 0) continue;
      const bx = this.sx(dr.x);
      const by = this.sy(dr.y) + 6 + Math.sin(now / 200 + dr.id) * 2;
      drawShadow(ctx, bx, by + 10, 10);
      drawDropIcon(ctx, bx, by, 24, now + dr.id * 97);
    }
    // 鳴り玉
    for (const b of s.bombsLive) {
      const bx = this.sx(b.x);
      const by = this.sy(b.y);
      drawShadow(ctx, bx, by + 10, 18);
      drawBombIcon(ctx, bx, by, 26, true, now, 1);
    }
    // 弾の線
    for (const tr of this.tracers) {
      const k = (now - tr.t0) / 90;
      if (k > 1) continue;
      ctx.strokeStyle = `rgba(255,240,170,${1 - k})`;
      ctx.lineWidth = 2.5 * (1 - k) + 0.5;
      ctx.beginPath();
      ctx.moveTo(this.sx(tr.x1) + Math.sign(tr.x2 - tr.x1) * 22, this.sy(tr.y1) - 16);
      ctx.lineTo(this.sx(tr.x2), this.sy(tr.y2) - 16);
      ctx.stroke();
    }
    this.tracers = this.tracers.filter((tr) => now - tr.t0 < 90);
    // 敵と自分を y の順に（奥＝上から）
    const items: { y: number; draw: () => void }[] = [];
    const keys: number[] = [];
    for (const e of s.enemies) {
      if (!vis(e.x)) continue;
      keys.push(e.id);
      const q = this.interp.get(e.id, e.x, e.y, now);
      items.push({ y: q.y, draw: () => this.drawFoe(e, q, now) });
    }
    this.interp.keep([...keys, 'me']);
    items.push({
      y: me.y,
      draw: () => {
        const cx = this.sx(me.x);
        const foot = this.sy(me.y) + TS * 0.3;
        drawShadow(ctx, cx, foot, TS * 0.5);
        const sw = clamp01(1 - (now - this.shoveT) / 220);
        const fire = clamp01(1 - (now - this.fireT) / 120);
        drawPlayer(ctx, cx, foot - TS * 0.48, TS * 0.95, {
          face: p.face,
          tool: 'gun',
          lamp: true,
          walk: me.moving ? me.walk : 0,
          swing: Math.max(sw, fire * 0.25),
          flash: this.flash.level('me', now, 160),
          squash: fire * -0.04,
          idle: now,
          glow: p.healT > 0 ? 'rgba(125,255,154,0.35)' : null,
        });
        hereMarker(ctx, cx, foot, TS * 0.9, now);
        // 手当て・探すの輪
        if (p.healT > 0) this.ring(cx, foot - TS * 1.25, 1 - p.healT / 30, '#7dff9a', '手当て');
        const c = s.caches.find((q) => !q.taken && q.prog > 0 && Math.abs(q.x - p.x) <= 1.2 && Math.abs(q.y - p.y) <= 1.6);
        if (c) this.ring(cx, foot - TS * 1.25, c.prog / 25, '#ffe27a', '探す');
        if (p.reload > 0) this.ring(cx, foot - TS * 1.25, 1 - p.reload / 12, '#cfd6e0', '弾込め');
      },
    });
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.draw();
    // 群れの数を頭上に（左右それぞれの塊）
    for (const f of [-1, 1]) {
      const g = s.enemies.filter((e) => e.mob && e.state !== 'idle' && (e.x - p.x) * f > 0.3 && vis(e.x));
      if (g.length < 3) continue;
      const ax = g.reduce((a, e) => a + e.x, 0) / g.length;
      const ty = Math.min(...g.map((e) => e.y));
      const cx = this.sx(ax);
      const cy = this.sy(ty) - TS * 0.9;
      ctx.save();
      const big = s.director.phase === 'peak';
      // 最後の大きな群れは大きな字で、減るほど赤→黄→緑
      const k = clamp01(g.length / 20);
      const col = !big ? '#ff9a7a' : k > 0.5 ? '#ff4d5e' : k > 0.2 ? '#ffd84a' : '#7dff9a';
      const bw = big ? 96 : 68;
      const bh = big ? 34 : 22;
      const by = big ? cy - 10 : cy;
      ctx.fillStyle = 'rgba(30,10,10,0.8)';
      ctx.beginPath();
      ctx.roundRect(cx - bw / 2, by - bh / 2, bw, bh, 8);
      ctx.fill();
      if (big) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = col;
      ctx.font = big ? 'bold 24px sans-serif' : 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(big ? `残り ${g.length}` : `群れ ${g.length}`, cx, by + 1);
      ctx.restore();
    }
  }

  private ring(cx: number, cy: number, k: number, color: string, label: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.arc(cx, cy, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp01(k));
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy - 18);
    ctx.restore();
  }

  private drawFoe(e: Enemy, q: { x: number; y: number; walk: number; moving: boolean }, now: number): void {
    const ctx = this.ctx;
    const cx = this.sx(q.x);
    const foot = this.sy(q.y) + TS * 0.3;
    const big = e.kind === 'brute';
    const size = big ? TS * 1.5 : TS * 0.82;
    drawShadow(ctx, cx, foot, size * 0.5);
    ctx.save();
    if (e.state === 'idle') ctx.globalAlpha = 0.75;
    const wind = big && e.windup > 0 ? e.windup / 8 : 0;
    if (wind > 0) {
      // 大男の振りかぶりの予告（赤い扇）
      ctx.fillStyle = `rgba(255,40,50,${0.15 + wind * 0.35})`;
      ctx.beginPath();
      ctx.moveTo(cx, foot - size * 0.4);
      ctx.arc(cx, foot - size * 0.4, TS * 1.5, e.face > 0 ? -0.8 : Math.PI - 0.8, e.face > 0 ? 0.8 : Math.PI + 0.8);
      ctx.closePath();
      ctx.fill();
    }
    drawEnemy(ctx, cx, foot - size * 0.45, size, big ? 'brute' : 'runner', big ? '#8a6a5a' : e.mob ? ZOMBIE : '#8e9a84', e.face, {
      bob: q.moving || e.state === 'chase' ? (now / 380 + e.id * 0.37) % 1 : 0,
      flash: this.flash.level(e.id, now, 110),
      lunge: !big && e.atkCd > 7 ? (e.atkCd - 7) / 3 : 0,
      windup: wind,
      squash: e.state === 'stun' ? -0.15 : 0,
    });
    ctx.restore();
    if (e.state === 'idle') {
      ctx.fillStyle = 'rgba(200,220,255,0.8)';
      ctx.font = '12px sans-serif';
      const k = (now / 900 + e.id * 0.2) % 1;
      ctx.fillText('z', cx + 10 + k * 6, foot - size - k * 12);
    }
    if (e.state === 'stun') {
      ctx.fillStyle = '#fff59a';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText('★', cx - 6 + Math.sin(now / 80) * 5, foot - size - 4);
    }
    if (big) {
      const w = TS * 1.1;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(cx - w / 2, foot - size - 14, w, 6);
      ctx.fillStyle = '#ff6b4a';
      ctx.fillRect(cx - w / 2, foot - size - 14, (w * e.hp) / e.maxHp, 6);
    }
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const p = s.player;
    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, W, HUD_H);
    ctx.textBaseline = 'middle';
    // HP
    ctx.fillStyle = '#cfd6e0';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('HP', 14, 22);
    ctx.fillStyle = '#2a2e36';
    ctx.fillRect(44, 12, 220, 20);
    const hk = p.hp / p.maxHp;
    ctx.fillStyle = hk > 0.5 ? '#5ad06a' : hk > 0.3 ? '#ffb347' : '#ff4d5e';
    ctx.fillRect(44, 12, 220 * hk, 20);
    ctx.fillStyle = '#fff';
    ctx.fillText(`${p.hp}`, 50, 22);
    // 弾
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText('弾', 284, 22);
    for (let i = 0; i < p.magMax; i++) {
      ctx.fillStyle = i < p.mag ? '#d9a441' : '#3a3d44';
      ctx.fillRect(306 + i * 9, 13, 6, 18);
    }
    ctx.fillStyle = p.reserve + p.mag < 30 ? '#ff6b6b' : '#e8e2c0';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`${p.mag} / ${p.reserve}`, 446, 22);
    // キット・鳴り玉
    for (let i = 0; i < 2; i++) {
      ctx.globalAlpha = i < p.kits ? 1 : 0.2;
      drawMedIcon(ctx, 560 + i * 34, 22, 28);
    }
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = i < p.bombs ? 1 : 0.2;
      drawBombIcon(ctx, 742 + i * 22, 22, 26);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#9aa3b0';
    ctx.font = '12px sans-serif';
    ctx.fillText('キット（足りない HP の 80%）', 540, 50);
    ctx.fillText('鳴り玉', 728, 50);
    // 区間の地図
    const mx = 820;
    const mw = 440;
    ctx.fillStyle = '#cfd6e0';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`区間 ${Math.min(s.chapters, s.chapter + 1)}/${s.chapters}`, mx, 16);
    ctx.fillStyle = '#2a2e36';
    ctx.fillRect(mx, 30, mw, 12);
    const k = clamp01((p.x - 3) / (s.len - 9));
    ctx.fillStyle = '#4a6a8a';
    ctx.fillRect(mx, 30, mw * k, 12);
    ctx.fillStyle = '#7dff9a';
    ctx.fillRect(mx + mw - 6, 26, 6, 20);
    for (const c of s.caches) {
      if (c.taken) continue;
      const cx = mx + mw * clamp01((c.x - 3) / (s.len - 9));
      ctx.fillStyle = c.relax ? '#7fe0ff' : c.kind === 'med' ? '#ff6b6b' : c.kind === 'ammo' ? '#d9a441' : '#ff8a3d';
      ctx.fillRect(cx - 2, c.y === 0 ? 24 : 44, 4, 6);
    }
    ctx.fillStyle = '#ffd84a';
    ctx.beginPath();
    ctx.arc(mx + mw * k, 36, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9aa3b0';
    ctx.font = '12px sans-serif';
    ctx.fillText(`撃破 ${s.metrics.kills}・凌いだ山場 ${s.metrics.survived}・${Math.floor(s.tick / 600)}:${String(Math.floor(s.tick / 10) % 60).padStart(2, '0')}`, mx + 110, 16);
    if (this.mobGrow > 0 && s.director.phase !== 'safe') {
      const sec = Math.max(0, Math.floor((s.tick - s.director.chapterStart) / 10));
      const add = Math.round((this.mobGrow * sec) / 60);
      ctx.fillStyle = add >= 4 ? '#ff8a7a' : '#ffb3a0';
      ctx.fillText(`区間の時計 ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} — 群れ +${add}体（長くいるほど大きい）`, mx, 58);
    }
    void now;
  }

  /** 指揮者の気配の札（強度・段・群れまで・静けさの残り）と凡例 */
  private drawCard(s: GameState, now: number): void {
    const ctx = this.ctx;
    const d = s.director;
    ctx.fillStyle = '#121418';
    ctx.fillRect(0, CARD_Y, W, CARD_H);
    const x = 14;
    const y = CARD_Y + 10;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    if (!s.reveal) {
      ctx.fillStyle = '#6a7380';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('指揮者の気配: 見えない（?tune=reveal=0）', x, y + 14);
    } else {
      const ph = d.phase;
      ctx.fillStyle = PHASE_COLOR[ph];
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`指揮者の気配: ${s.flat ? '一定（対照）' : PHASE_NAME[ph]}`, x, y + 12);
      // 強度の棒
      const bw = 360;
      ctx.fillStyle = '#2a2e36';
      ctx.fillRect(x, y + 30, bw, 16);
      const peakAt = this.peakAt;
      const crescAt = this.crescAt;
      const ik = clamp01(d.intensity / peakAt);
      const g = ctx.createLinearGradient(x, 0, x + bw, 0);
      g.addColorStop(0, '#ffd27a');
      g.addColorStop(1, '#ff4d5e');
      ctx.fillStyle = ph === 'build' ? g : '#555';
      ctx.fillRect(x, y + 30, bw * (ph === 'build' ? ik : ph === 'peak' ? 1 : 0), 16);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x + bw - 1, y + 26, 2, 24);
      if (crescAt > 0) {
        ctx.strokeStyle = '#ff6b6b';
        ctx.strokeRect(x + bw * crescAt - 1, y + 26, 2, 24);
      }
      ctx.fillStyle = '#e8e8e8';
      ctx.font = '12px sans-serif';
      ctx.fillText(
        crescAt > 0
          ? `強度 ${Math.round(d.intensity)} / ${peakAt}（赤の印 ${Math.round(peakAt * crescAt)} で最後の大きな群れを予告）`
          : `強度 ${Math.round(d.intensity)} / ${peakAt}（傷を受ける・近くで倒すと上がる。満ちると出現が止まる）`,
        x,
        y + 60,
      );

      // 右: 群れまで・静けさ
      const rx = x + 400;
      ctx.font = 'bold 16px sans-serif';
      const sideTxt = d.nextSide === 'back' ? '後ろから' : d.nextSide === 'front' ? '前から' : '前後から';
      if (ph === 'build' && d.crescIn > 0) {
        ctx.fillStyle = Math.sin(now / 140) > 0 ? '#ff4d5e' : '#ff9a9a';
        const dist = d.crescX > 0 ? Math.max(0, Math.ceil(d.crescX - s.player.x)) : 0;
        ctx.fillText(`最後の大きな群れ（${sideTxt}）: 赤い線まで ${dist} マス`, rx, y + 12);
        ctx.fillStyle = '#ffb3b3';
        ctx.font = '13px sans-serif';
        ctx.fillText(`弾込め・手当てを済ませてから越える。待つと ${fmtSec(d.crescIn)} 後に勝手に来る`, rx, y + 36);
      } else if (ph === 'build') {
        const warn = d.mobIn <= 50;
        ctx.fillStyle = warn ? (Math.sin(now / 120) > 0 ? '#ff8a3d' : '#ffd27a') : '#ffb347';
        // v0.3.0: 「次の群れまで n 秒」は読んでも得にならなかった（v2 −4.3、v0.3.0 −0.0）ので、向きだけを見せる
        ctx.fillText(`次の群れ: ${sideTxt}（遠吠えが聞こえたら 3 秒）`, rx, y + 12);
        if (d.mobBonus >= 1) {
          ctx.fillStyle = '#ff6b6b';
          ctx.font = '13px sans-serif';
          ctx.fillText(`籠もり: 次の群れ +${Math.round(d.mobBonus)}体（前へ進むと止まる）`, rx, y + 36);
        } else {
          ctx.fillStyle = '#9aa3b0';
          ctx.font = '13px sans-serif';
          ctx.fillText('立ち止まると徘徊者が寄ってくる', rx, y + 36);
        }
      } else if (ph === 'peak') {
        ctx.fillStyle = '#ff4d5e';
        ctx.fillText('最後の大きな群れ — 片付ければ静けさ（新しい敵は来ない）', rx, y + 12);
      } else if (ph === 'relax') {
        ctx.fillStyle = '#7fe0ff';
        ctx.fillText(`静けさ 残り ${fmtSec(d.relaxLeft)}`, rx, y + 12);
        const bw2 = 300;
        ctx.fillStyle = '#2a2e36';
        ctx.fillRect(rx, y + 26, bw2, 12);
        ctx.fillStyle = '#7fe0ff';
        ctx.fillRect(rx, y + 26, (bw2 * d.relaxLeft) / Math.max(1, d.relaxLen), 12);
        ctx.fillStyle = '#bff2ff';
        ctx.font = '13px sans-serif';
        const tail = Math.floor((d.relaxIdle / 100) * this.relaxTail);
        if (this.relaxTail > 0 && tail > 0) {
          // v0.3.0: 立ち止まった分だけ、静けさの終わりに後ろから追いつく
          ctx.fillStyle = Math.sin(now / 160) > 0 ? '#ff9a7a' : '#ffc2b0';
          ctx.font = 'bold 13px sans-serif';
          ctx.fillText(`立ち止まった分、静けさの終わりに後ろから ${tail}体が追いつく — 進むか拾うか`, rx, y + 52);
        } else
          ctx.fillText(
            this.relaxTail > 0 ? `前へ進むと 2 倍で減る。立ち止まると 10 秒ごとに ${this.relaxTail}体が後ろから追いつく` : '前へ進むと 2 倍の速さで減る。青い扉は静けさの間だけ開いている',
            rx,
            y + 52,
          );
      } else {
        ctx.fillStyle = '#7dff9a';
        ctx.fillText('弾 110 まで・キット 1 まで補給', rx, y + 12);
      }
      if (this.lastSurvived && now - this.lastSurvived.t0 < 12000) {
        ctx.fillStyle = '#7fe0ff';
        ctx.font = '13px sans-serif';
        const L = this.lastSurvived;
        ctx.fillText(`前の山場: 銃 ${L.gun}・押し返し ${L.shove}・鳴り玉 ${L.bomb} 体`, rx + 470, y + 12);
        ctx.fillText(`傷 ${L.dmg}・${L.secs}秒`, rx + 470, y + 30);
      }
    }
    // 凡例
    drawLegend(
      ctx,
      x,
      CARD_Y + CARD_H - 30,
      22,
      [
        { label: '自分', draw: (c, lx, ly, sz) => drawPlayer(c, lx + sz / 2, ly + sz / 2, sz, { tool: 'gun', lamp: true }) },
        { label: '群れ', draw: (c, lx, ly, sz) => drawEnemy(c, lx + sz / 2, ly + sz / 2, sz, 'runner', ZOMBIE) },
        { label: '眠る徘徊者 z', draw: (c, lx, ly, sz) => drawEnemy(c, lx + sz / 2, ly + sz / 2, sz, 'runner', '#8e9a84') },
        { label: '大男', draw: (c, lx, ly, sz) => drawEnemy(c, lx + sz / 2, ly + sz / 2, sz, 'brute', '#8a6a5a') },
        { label: '弾', draw: (c, lx, ly, sz) => drawAmmoIcon(c, lx + sz / 2, ly + sz / 2, sz) },
        { label: '落ちた弾', draw: (c, lx, ly, sz) => drawDropIcon(c, lx + sz / 2, ly + sz / 2, sz, 0) },
        { label: 'キット', draw: (c, lx, ly, sz) => drawMedIcon(c, lx + sz / 2, ly + sz / 2, sz) },
        { label: '鳴り玉', draw: (c, lx, ly, sz) => drawBombIcon(c, lx + sz / 2, ly + sz / 2, sz) },
        { label: '物置の扉', draw: (c, lx, ly, sz) => { c.fillStyle = '#6a4a2e'; c.fillRect(lx + 3, ly + 2, sz - 6, sz - 4); } },
        { label: '静けさだけ開く扉', draw: (c, lx, ly, sz) => { c.fillStyle = '#3d6a80'; c.fillRect(lx + 3, ly + 2, sz - 6, sz - 4); c.strokeStyle = '#7fe0ff'; c.strokeRect(lx + 2, ly + 1, sz - 4, sz - 2); } },
        { label: '壁（レンガ）', draw: (c, lx, ly, sz) => tileRock(c, lx, ly, sz, 1, 0, '#5b4f4a') },
        { label: '安全部屋', draw: (c, lx, ly, sz) => { c.fillStyle = '#263a2c'; c.fillRect(lx + 4, ly, sz - 8, sz); c.strokeStyle = '#7dff9a'; c.strokeRect(lx + 4, ly, sz - 8, sz); } },
      ],
      W - 28,
    );
  }

  private drawBanner(s: GameState, now: number): void {
    const ctx = this.ctx;
    const g = this.banners.get(now, 2100, 6000, s.tick * 100);
    if (!g) return;
    const { b, k } = g;
    const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.85 ? (1 - k) / 0.15 : 1;
    const y = ROAD_Y + 70;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, y - 30, W, 60);
    ctx.fillStyle = b.color;
    ctx.font = `bold ${Math.round(26 * (k < 0.15 ? 0.7 + 0.3 * a : 1))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.text + (b.n > 1 ? ` ×${b.n}` : ''), W / 2, y);
    ctx.restore();
  }

  private drawEnd(s: GameState): void {
    const ctx = this.ctx;
    const m = s.metrics;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    const w = 560;
    const h = 230;
    const x = (W - w) / 2;
    const y = ROAD_Y + 90;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = s.won ? '#7dff9a' : '#ff4d5e';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = s.won ? '#7dff9a' : '#ff4d5e';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(s.won ? '脱出した！' : '倒れた', W / 2, y + 40);
    ctx.fillStyle = '#e8e8e8';
    ctx.font = '16px sans-serif';
    const lines = [
      `点 ${m.score}（進んだ ${m.progress.toFixed(2)} 区間）・${Math.floor(m.ticks / 600)}分${Math.floor(m.ticks / 10) % 60}秒`,
      `撃破 ${m.kills}（鳴り玉 ${m.bombKills}）・受けた傷 ${m.dmgTaken}・キット ${m.kitsUsed} 回（+${m.healedHp}）`,
      `ピーク ${m.peaks} 回・凌いだ ${m.survived} 回・静けさ ${Math.round(m.relaxTicks / 10)} 秒（そのうち進んだ ${Math.round(m.relaxAdvance)} マス）`,
      `物置 ${m.cachesTaken}（静けさに ${m.relaxSearch}・ビルドアップに ${m.buildSearch}）・閉まった青い扉 ${m.relaxMissed}`,
      'R: もう一度',
    ];
    lines.forEach((l, i) => ctx.fillText(l, W / 2, y + 80 + i * 28));
    ctx.restore();
  }
}
