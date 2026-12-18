/**
 * 059-combat-doorboon の描画。core の state を読むだけ（書き換えない）。
 * ロジックは 10tps、描画は requestAnimationFrame（main.ts の startLoop）。出来事は state.events を tick ごとに拾う。
 */
import { PLAYER, TUNE, healAmount } from '../core/game';
import {
  DUOS,
  ELEM_JA,
  ENEMY_JA,
  H,
  SLOT_JA,
  SLOTS,
  W,
  elemLevels,
  type Door,
  type Elem,
  type Enemy,
  type GameState,
  type Slot,
} from '../core/types';
import { drawEnemy, drawLegend, drawPlayer, drawShadow, tileFloor, tileRock, shade, hash01 } from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, clamp01, easeOutBack, hereMarker, type LightSpot } from './juice';

export const T = 48;
export const BX = 0;
export const BY = 46;
export const VIEW_W = 1040;
export const VIEW_H = 46 + 12 * 48 + 80;
const PANEL_X = W * T + 10;

export const ELEM_COLOR: Record<Elem, string> = { thunder: '#ffe14a', fire: '#ff7a33', ice: '#8fe3ff', wind: '#8cf5a8' };
const ENEMY_LOOK: Record<Enemy['kind'], { size: number; color: string }> = {
  grunt: { size: 40, color: '#b4503c' },
  archer: { size: 38, color: '#5c7a3a' },
  brute: { size: 58, color: '#7a4a8c' },
  caster: { size: 40, color: '#5a4aa8' },
  boss: { size: 96, color: '#8c2f2f' },
};

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
}

/** 属性の印（雷のいなずま・炎・雪の結晶・風の渦）。x,y は左上、s は一辺 */
export function drawElemIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, e: Elem | null, dim = false): void {
  ctx.save();
  ctx.globalAlpha = dim ? 0.4 : 1;
  const cx = x + s / 2;
  const cy = y + s / 2;
  const col = e ? ELEM_COLOR[e] : '#9aa4b0';
  ctx.fillStyle = 'rgba(10,12,20,0.75)';
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(1.5, s * 0.06);
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.strokeStyle = col;
  const u = s / 10;
  if (e === 'thunder') {
    ctx.beginPath();
    ctx.moveTo(cx + u * 1.2, cy - u * 3.8);
    ctx.lineTo(cx - u * 1.8, cy + u * 0.5);
    ctx.lineTo(cx + u * 0.2, cy + u * 0.5);
    ctx.lineTo(cx - u * 1.2, cy + u * 3.8);
    ctx.lineTo(cx + u * 2, cy - u * 0.8);
    ctx.lineTo(cx, cy - u * 0.8);
    ctx.closePath();
    ctx.fill();
  } else if (e === 'fire') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - u * 3.8);
    ctx.quadraticCurveTo(cx + u * 3.6, cy, cx + u * 1.6, cy + u * 3.2);
    ctx.quadraticCurveTo(cx, cy + u * 4, cx - u * 1.6, cy + u * 3.2);
    ctx.quadraticCurveTo(cx - u * 3.4, cy - u * 0.4, cx, cy - u * 3.8);
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.beginPath();
    ctx.ellipse(cx, cy + u * 1.6, u * 1.1, u * 1.6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (e === 'ice') {
    ctx.lineWidth = u * 0.8;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * u * 3.6, cy - Math.sin(a) * u * 3.6);
      ctx.lineTo(cx + Math.cos(a) * u * 3.6, cy + Math.sin(a) * u * 3.6);
      ctx.stroke();
    }
  } else if (e === 'wind') {
    ctx.lineWidth = u * 0.8;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      const yy = cy - u * 2 + i * u * 2;
      ctx.moveTo(cx - u * 3.2, yy);
      ctx.bezierCurveTo(cx - u, yy - u * 1.2, cx + u, yy + u * 1.2, cx + u * 3.2 - i * u, yy);
      ctx.stroke();
    }
  } else {
    ctx.font = `bold ${Math.round(s * 0.5)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('—', cx, cy);
  }
  ctx.restore();
}

/** 扉の報酬の印（強化＝属性、泉、鍛錬、欠片、門番） */
function drawRewardIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, d: { reward: string; elem: Elem | null; boss?: boolean }, t: number): void {
  if (d.boss) {
    ctx.save();
    ctx.fillStyle = '#2a0a0a';
    ctx.beginPath();
    ctx.arc(x + s / 2, y + s / 2, s * 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ff4a4a';
    ctx.lineWidth = 2;
    ctx.stroke();
    // 角のある兜
    ctx.fillStyle = '#ff6a5a';
    const cx = x + s / 2;
    const cy = y + s / 2;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.3, cy + s * 0.2);
    ctx.lineTo(cx - s * 0.36, cy - s * 0.3);
    ctx.lineTo(cx - s * 0.12, cy - s * 0.08);
    ctx.lineTo(cx + s * 0.12, cy - s * 0.08);
    ctx.lineTo(cx + s * 0.36, cy - s * 0.3);
    ctx.lineTo(cx + s * 0.3, cy + s * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }
  if (d.reward === 'boon') return drawElemIcon(ctx, x, y, s, d.elem);
  ctx.save();
  const cx = x + s / 2;
  const cy = y + s / 2;
  ctx.fillStyle = 'rgba(10,12,20,0.75)';
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2);
  ctx.fill();
  const u = s / 10;
  if (d.reward === 'heal') {
    ctx.strokeStyle = '#ff7aa8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ff5a8a';
    ctx.beginPath();
    ctx.moveTo(cx, cy + u * 3.2);
    ctx.bezierCurveTo(cx - u * 5, cy - u * 0.5, cx - u * 2, cy - u * 4.2, cx, cy - u * 1.6);
    ctx.bezierCurveTo(cx + u * 2, cy - u * 4.2, cx + u * 5, cy - u * 0.5, cx, cy + u * 3.2);
    ctx.fill();
  } else if (d.reward === 'forge') {
    ctx.strokeStyle = '#ffb35a';
    ctx.lineWidth = 2;
    ctx.stroke();
    // 金床と槌
    ctx.fillStyle = '#c0c6d0';
    ctx.fillRect(cx - u * 3.2, cy + u * 0.6, u * 6.4, u * 1.6);
    ctx.fillRect(cx - u * 1.2, cy + u * 2.2, u * 2.4, u * 1.4);
    ctx.save();
    ctx.translate(cx + u * 0.6, cy - u * 1.2);
    ctx.rotate(-0.6 + Math.sin(t / 200) * 0.15);
    ctx.fillStyle = '#8a5a2a';
    ctx.fillRect(-u * 0.4, -u * 0.2, u * 0.8, u * 3.4);
    ctx.fillStyle = '#e0e4ea';
    ctx.fillRect(-u * 1.6, -u * 1.4, u * 3.2, u * 1.4);
    ctx.restore();
  } else if (d.reward === 'shards') {
    ctx.strokeStyle = '#c89aff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#b07aff';
    for (let i = 0; i < 3; i++) {
      const ox = (i - 1) * u * 2.2;
      const oy = i === 1 ? -u * 1 : u * 0.6;
      ctx.beginPath();
      ctx.moveTo(cx + ox, cy + oy - u * 2.4);
      ctx.lineTo(cx + ox + u * 1.1, cy + oy);
      ctx.lineTo(cx + ox, cy + oy + u * 2.4);
      ctx.lineTo(cx + ox - u * 1.1, cy + oy);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 呪い師: 浮かぶローブと手の上の紫の玉（055/056 には無い新しい敵の絵） */
function drawCaster(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, flash: number, cast: number): void {
  const u = s / 10;
  const bob = Math.sin(t / 260) * u * 0.6;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.fillStyle = flash > 0 ? '#fff' : '#3c2f6e';
  ctx.strokeStyle = '#120a24';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -u * 4.6);
  ctx.quadraticCurveTo(u * 3.2, -u * 2, u * 3.4, u * 3.6);
  ctx.lineTo(u * 1.4, u * 2.8);
  ctx.lineTo(0, u * 3.8);
  ctx.lineTo(-u * 1.4, u * 2.8);
  ctx.lineTo(-u * 3.4, u * 3.6);
  ctx.quadraticCurveTo(-u * 3.2, -u * 2, 0, -u * 4.6);
  ctx.fill();
  ctx.stroke();
  // 顔の闇と目
  ctx.fillStyle = '#0c0818';
  ctx.beginPath();
  ctx.ellipse(0, -u * 2.2, u * 1.4, u * 1.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e0a0ff';
  ctx.fillRect(-u * 0.8, -u * 2.4, u * 0.5, u * 0.4);
  ctx.fillRect(u * 0.3, -u * 2.4, u * 0.5, u * 0.4);
  // 玉
  const g = ctx.createRadialGradient(u * 3, -u * 0.6, 1, u * 3, -u * 0.6, u * (1.6 + cast * 1.2));
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.4, '#c88aff');
  g.addColorStop(1, 'rgba(160,80,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(u * 3, -u * 0.6, u * (1.6 + cast * 1.2), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 門番: 大きな鎧の怪物（角の兜・大剣・肩の棘）。rage で赤く光る */
function drawBoss(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, flash: number, windup: number, rage: boolean, face: number): void {
  const u = s / 10;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(face, 1);
  ctx.rotate(-windup * 0.15);
  if (rage) {
    ctx.fillStyle = `rgba(255,60,40,${0.18 + 0.08 * Math.sin(t / 120)})`;
    ctx.beginPath();
    ctx.arc(0, 0, u * 6, 0, Math.PI * 2);
    ctx.fill();
  }
  const body = flash > 0 ? '#fff' : '#5a2424';
  ctx.fillStyle = body;
  ctx.strokeStyle = '#1a0808';
  ctx.lineWidth = 2;
  // 胴
  ctx.beginPath();
  ctx.moveTo(-u * 3, -u * 2);
  ctx.lineTo(u * 3, -u * 2);
  ctx.lineTo(u * 2.4, u * 3);
  ctx.lineTo(-u * 2.4, u * 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 肩の棘
  ctx.fillStyle = flash > 0 ? '#fff' : '#3a1414';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx * u * 2.4, -u * 2.2);
    ctx.lineTo(sx * u * 4.4, -u * 3.6);
    ctx.lineTo(sx * u * 3.6, -u * 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // 兜と角
  ctx.fillStyle = flash > 0 ? '#fff' : '#2a2a30';
  ctx.beginPath();
  ctx.arc(0, -u * 3.2, u * 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8d0b8';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx * u * 1.2, -u * 4.2);
    ctx.quadraticCurveTo(sx * u * 3, -u * 5.4, sx * u * 2.6, -u * 6.4);
    ctx.lineTo(sx * u * 0.6, -u * 4.6);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = rage ? '#ff3a2a' : '#ffb04a';
  ctx.fillRect(-u * 0.9, -u * 3.4, u * 0.6, u * 0.4);
  ctx.fillRect(u * 0.3, -u * 3.4, u * 0.6, u * 0.4);
  // 大剣
  ctx.save();
  ctx.translate(u * 2.8, -u * 0.2);
  ctx.rotate(0.5 - windup * 1.4);
  ctx.fillStyle = '#c8ccd4';
  ctx.fillRect(-u * 0.4, -u * 6, u * 0.8, u * 6);
  ctx.fillStyle = '#6a4a2a';
  ctx.fillRect(-u * 1.1, -u * 0.2, u * 2.2, u * 0.5);
  ctx.restore();
  // 足
  ctx.fillStyle = flash > 0 ? '#fff' : '#2a1010';
  ctx.fillRect(-u * 1.8, u * 3, u * 1.2, u * 1.6);
  ctx.fillRect(u * 0.6, u * 3, u * 1.2, u * 1.6);
  ctx.restore();
}

/** 棘の床: 下がっている時は穴の並び、予告で赤く光り先が覗く、上がると鋭い棘 */
function drawSpikeTile(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, state: 'down' | 'warn' | 'up', k: number): void {
  ctx.save();
  ctx.fillStyle = '#3a3036';
  ctx.fillRect(x + 2, y + 2, s - 4, s - 4);
  ctx.strokeStyle = state === 'warn' ? `rgba(255,80,60,${0.5 + 0.5 * k})` : '#241c22';
  ctx.lineWidth = state === 'warn' ? 3 : 1.5;
  ctx.strokeRect(x + 3, y + 3, s - 6, s - 6);
  for (let iy = 0; iy < 3; iy++)
    for (let ix = 0; ix < 3; ix++) {
      const px = x + s * (0.22 + ix * 0.28);
      const py = y + s * (0.26 + iy * 0.28);
      if (state === 'up') {
        ctx.fillStyle = '#d8dce4';
        ctx.beginPath();
        ctx.moveTo(px - s * 0.08, py + s * 0.08);
        ctx.lineTo(px, py - s * 0.14);
        ctx.lineTo(px + s * 0.08, py + s * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#6a6e78';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = state === 'warn' ? '#a04030' : '#140e12';
        ctx.beginPath();
        ctx.arc(px, py, s * 0.05, 0, Math.PI * 2);
        ctx.fill();
        if (state === 'warn') {
          ctx.fillStyle = '#c8ccd4';
          ctx.fillRect(px - 1, py - s * 0.06 * k, 2, s * 0.06 * k);
        }
      }
    }
  ctx.restore();
}

/** 扉: 石のアーチ。開いていると奥が光る。強い部屋は髑髏、門番は赤 */
function drawDoorArch(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, open: boolean, d: Door | null, t: number): void {
  ctx.save();
  ctx.fillStyle = '#4a4248';
  ctx.fillRect(x - s * 0.15, y, s * 1.3, s);
  ctx.fillStyle = open ? (d?.boss ? '#3a0808' : '#1a2440') : '#14101a';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.12, y + s);
  ctx.lineTo(x + s * 0.12, y + s * 0.42);
  ctx.arc(x + s / 2, y + s * 0.42, s * 0.38, Math.PI, 0);
  ctx.lineTo(x + s * 0.88, y + s);
  ctx.closePath();
  ctx.fill();
  if (open) {
    const g = ctx.createLinearGradient(0, y + s, 0, y);
    g.addColorStop(0, d?.boss ? 'rgba(255,60,40,0.6)' : 'rgba(120,180,255,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.7 + 0.3 * Math.sin(t / 300);
    ctx.fill();
    ctx.globalAlpha = 1;
  } else {
    // 閉じた格子
    ctx.strokeStyle = '#6a6470';
    ctx.lineWidth = 2;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(x + s * (0.12 + i * 0.19), y + s * 0.15);
      ctx.lineTo(x + s * (0.12 + i * 0.19), y + s);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#7a7078';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s * 0.42, s * 0.42, Math.PI, 0);
  ctx.stroke();
  ctx.restore();
}

function drawSkull(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.save();
  ctx.fillStyle = '#f0e8d8';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.15, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillRect(cx - r * 0.55, cy + r * 0.5, r * 1.1, r * 0.55);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.arc(cx - r * 0.38, cy - r * 0.15, r * 0.26, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.38, cy - r * 0.15, r * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(100);
  private ps = new Particles(900);
  private fl = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private bolts: { x: number; y: number; x2: number; y2: number; t: number }[] = [];
  private rings: { x: number; y: number; r: number; t: number; color: string; max: number }[] = [];
  /** 組み合わせがそろった時刻（字を大きくする） */
  private duoAt = new Map<string, number>();
  private ghosts: { x: number; y: number; t: number; fx: number }[] = [];
  private slashes: { x: number; y: number; fx: number; fy: number; t: number; big: boolean }[] = [];
  private lastRoom = -1;
  private hurtT = 0;
  private lastTick = -1;
  /** 3択のカードの場所（クリック・タップ） */
  cards: Rect[] = [];
  /** マウスの所（狙いの線） */
  hover: { x: number; y: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.banners.clear();
    this.ps.clear();
    this.fl.clear();
    this.lastRoom = -1;
    this.lastTick = -1;
    this.bolts = [];
    this.rings = [];
  }

  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px - BX) / T, y: (py - BY) / T };
  }

  /** 1tick 進んだ後に呼ぶ: 出来事を拾って粒子・数字・揺れにする */
  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    if (s.room !== this.lastRoom) {
      this.lastRoom = s.room;
      this.ps.clear();
      this.fl.clear();
      this.bolts = [];
      this.rings = [];
    }
    for (const e of s.events) {
      const x = e.x * T;
      const y = e.y * T;
      switch (e.k) {
        case 'hit': {
          const col = e.text === 'thunder' ? ELEM_COLOR.thunder : e.text === 'fire' ? ELEM_COLOR.fire : e.text === 'ice' ? ELEM_COLOR.ice : e.text === 'wind' ? ELEM_COLOR.wind : '#ffffff';
          this.fl.addSum(x, y - 22, 'hit' + (e.text ?? ''), e.v ?? 0, col, 13, 0.7, 50);
          this.ps.emit(x, y, { count: 5, colors: [col, '#ffffff'], speed: [60, 160], life: [0.15, 0.3], size: [2, 3], shape: 'spark' });
          if (e.id) this.flash.hit(e.id, now, 110);
          break;
        }
        case 'kill':
          this.ps.emit(x, y, { count: 18, colors: ['#3a1a1a', '#8a2a2a', '#d8c8b0'], speed: [80, 240], life: [0.3, 0.7], size: [2, 5], gravity: 300, drag: 2 });
          this.ps.emit(x, y, { count: 1, colors: ['rgba(255,255,255,0.5)'], speed: [0, 0], life: [0.3, 0.3], size: [26, 26], shape: 'ring' });
          this.shake.add(e.text === 'boss' ? 0.9 : 0.12);
          if (e.text === 'boss') this.banners.push('門番を倒した！', '#ffd84a', 'boss', now, at);
          break;
        case 'hurt':
          this.fl.add(x, y - 30, `-${e.v}`, '#ff5a5a', 18, 1);
          this.shake.add(0.45);
          this.hurtT = now;
          this.flash.hit('p', now, 160);
          this.ps.emit(x, y, { count: 12, colors: ['#ff4a4a', '#ffffff'], speed: [80, 200], life: [0.2, 0.45], size: [2, 4] });
          break;
        case 'swing':
          this.slashes.push({ x, y, fx: e.x2 ?? 0, fy: e.y2 ?? 1, t: now, big: e.v === 1 });
          break;
        case 'dash':
          for (let i = 0; i < 4; i++) this.ghosts.push({ x: x + ((e.x2! * T - x) * i) / 4, y: y + ((e.y2! * T - y) * i) / 4, t: now + i * 20, fx: Math.sign((e.x2 ?? e.x) - e.x) || 1 });
          this.ps.emit(x, y + 10, { count: 8, colors: ['#c8c0b0', '#8a8278'], speed: [30, 90], life: [0.3, 0.5], size: [3, 6], shape: 'smoke' });
          break;
        case 'bolt':
          this.bolts.push({ x: (e.x2 ?? e.x) * T, y: (e.y2 ?? e.y) * T, x2: x, y2: y, t: now });
          this.ps.emit(x, y, { count: 8, colors: ['#fff6a0', '#ffe14a'], speed: [80, 220], life: [0.12, 0.3], size: [2, 3], shape: 'spark' });
          this.shake.add(0.06);
          break;
        case 'ignite':
          this.ps.emit(x, y, { count: 10, colors: ['#ff7a33', '#ffd24a', '#ff3a1a'], speed: [30, 110], angle: -Math.PI / 2, spread: 1.2, life: [0.3, 0.6], size: [2, 5] });
          break;
        case 'resist':
          this.fl.addMerge(x, y - 70, `慣れた: ${RESIST_JA[e.text ?? ''] ?? e.text} ×${(1 - TUNE.bossAdapt).toFixed(1)}`, RESIST_COLOR[e.text ?? ''] ?? '#fff', 18, 1.2, 60);
          this.rings.push({ x, y, r: 1.4 * T, t: now, color: RESIST_COLOR[e.text ?? ''] ?? '#fff', max: 200 });
          break;
        case 'freeze':
          this.fl.add(x, y - 34, '凍った', ELEM_COLOR.ice, 13, 0.8);
          this.ps.emit(x, y, { count: 12, colors: ['#dff6ff', '#8fe3ff'], speed: [40, 140], life: [0.3, 0.6], size: [2, 4], shape: 'square' });
          break;
        case 'shatter':
          this.fl.add(x, y - 40, '砕けた！', '#dff6ff', 18, 1.1);
          this.ps.emit(x, y, { count: 30, colors: ['#ffffff', '#8fe3ff', '#bdf0ff'], speed: [120, 320], life: [0.3, 0.8], size: [3, 7], shape: 'square', gravity: 200 });
          this.shake.add(0.4);
          break;
        case 'slam':
          if (e.v && e.v > 0) this.rings.push({ x, y, r: e.v * T, t: now, color: '#ff8a5a', max: 260 });
          this.ps.emit(x, y, { count: 10, colors: ['#9a8a7a', '#5a524a'], speed: [60, 180], life: [0.3, 0.6], size: [3, 6], gravity: 200 });
          this.shake.add(e.v ? 0.25 : 0.15);
          break;
        case 'steam':
          this.fl.add(x, y - 40, '蒸気！', '#ffffff', 16, 1);
          this.ps.emit(x, y, { count: 24, colors: ['rgba(255,255,255,0.8)', 'rgba(220,230,240,0.6)'], speed: [40, 140], life: [0.5, 1], size: [8, 16], shape: 'smoke' });
          this.shake.add(0.3);
          break;
        case 'blast':
          this.rings.push({ x, y, r: (e.v ?? 1.5) * T, t: now, color: '#ff9a3a', max: 300 });
          this.ps.emit(x, y, { count: 20, colors: ['#ffd24a', '#ff7a33', '#5a2a1a'], speed: [80, 260], life: [0.25, 0.6], size: [3, 6] });
          this.shake.add(0.22);
          break;
        case 'gust':
          this.rings.push({ x, y, r: (e.v ?? 2) * T, t: now, color: '#8cf5a8', max: 300 });
          this.ps.emit(x, y, { count: 16, colors: ['#dfffe8', '#8cf5a8'], speed: [120, 260], life: [0.2, 0.45], size: [2, 4], shape: 'spark' });
          break;
        case 'nova':
          this.rings.push({ x, y, r: (e.v ?? 2) * T, t: now, color: '#8fe3ff', max: 300 });
          break;
        case 'duo':
          if (e.v === 1) for (const d of DUOS) if (e.text?.endsWith(d.ja)) this.duoAt.set(d.ja, now);
          if (e.v === 1) this.banners.push(`${e.text}！ ${DUOS.find((d) => e.text?.endsWith(d.ja))?.desc ?? ''}`, '#ffd84a', 'duo' + e.text, now, at);
          else {
            // v0.2.0: 組み合わせの字を大きく。そろってから 8 秒は特に大きく＋金の輪
            const fresh = now - (this.duoAt.get(e.text ?? '') ?? -1e9) < 8000;
            this.fl.addMerge(x, y - 52, e.text ?? '', '#ffd84a', fresh ? 26 : 20, 1.0, 90);
            if (fresh) this.rings.push({ x, y, r: 1.2 * T, t: now, color: '#ffd84a', max: 260 });
          }
          break;
        case 'interrupt':
          this.fl.add(x, y - 36, '止めた', '#8cf5a8', 12, 0.7);
          break;
        case 'dodge':
          this.fl.addMerge(x, y - 40, 'かわした', '#9ad8ff', 12, 0.7, 60);
          break;
        case 'spike':
          this.ps.emit(x, y, { count: 8, colors: ['#d8dce4', '#ff5a5a'], speed: [60, 140], life: [0.2, 0.4], size: [2, 3], shape: 'spark' });
          break;
        case 'cast':
          this.ps.emit(x, y, { count: 6, colors: ['#ffffff'], speed: [40, 100], life: [0.15, 0.3], size: [2, 3] });
          break;
        case 'clear':
          this.banners.push(s.boss ? '門番を倒した——ラン成功！' : `部屋 ${e.v} を片付けた！`, '#6cff9a', 'clear', now, at);
          this.ps.emit(8 * T, 6 * T, { count: 40, colors: ['#ffd84a', '#ffffff', '#6cff9a'], speed: [100, 300], life: [0.5, 1.1], size: [2, 5], gravity: 120 });
          break;
        case 'enter':
          this.banners.push(e.text === '門番' ? '最後の部屋——門番' : `部屋 ${e.v} / ${TUNE.rooms + 1}${e.text ? '（' + e.text + '）' : ''}`, e.text === '門番' ? '#ff6a5a' : e.text ? '#ffb070' : '#cfe0ff', 'enter', now, at);
          break;
        case 'wave':
          this.banners.push('次の波が来る', '#ffb070', 'wave', now, at);
          break;
        case 'heal':
          this.fl.add(x, y - 34, `+${e.v} HP`, '#ff7aa8', 18, 1.2);
          this.banners.push(`泉: HP +${e.v}`, '#ff7aa8', 'reward', now, at);
          break;
        case 'forge':
          this.banners.push(`鍛錬: 攻撃 +${e.v}%`, '#ffb35a', 'reward', now, at);
          break;
        case 'shards':
          this.banners.push(`欠片 +${e.v}（次のランへ持ち越す）`, '#c89aff', 'reward', now, at);
          break;
        case 'pick': {
          const [slot, rest] = (e.text ?? '').split(':');
          const el = rest?.replace(/\d/, '') as Elem;
          const lvN = Number(rest?.slice(-1));
          if (TUNE.lv3Form && lvN >= 3 && LV3_DESC[slot as Slot]?.[el]) this.banners.push(`Lv3 で形が変わる！ ${SLOT_JA[slot as Slot]}: ${LV3_DESC[slot as Slot][el]}`, ELEM_COLOR[el] ?? '#fff', 'pick', now, at);
          else this.banners.push(`${SLOT_JA[slot as Slot]} ← ${ELEM_JA[el]} Lv${lvN}`, ELEM_COLOR[el] ?? '#fff', 'pick', now, at);
          break;
        }
        case 'revive':
          this.banners.push('再起！ HP 40% で立ち上がる', '#ffd84a', 'revive', now, at);
          break;
      }
    }
    if (s.over) this.banners.push(s.metrics.win ? 'ラン成功！' : `倒れた…… 部屋 ${s.room} まで`, s.metrics.win ? '#6cff9a' : '#ff6a6a', 'end', now, at);
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    this.ps.update(dt);
    this.fl.update(dt);
    this.shake.update(dt);
    ctx.fillStyle = '#0d0b12';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    const sh = this.shake.offset(now, 9);
    ctx.save();
    ctx.translate(BX + sh.x, BY + sh.y);
    this.drawRoom(s, now);
    this.drawHazards(s, now);
    this.drawFires(s, now);
    this.drawActors(s, now);
    this.drawShots(s, now);
    this.drawFx(now);
    this.ps.draw(ctx, 0, 0);
    // 部屋の明かり（松明と自分のまわりだけ明るい）
    const pl = this.interp.get('p', s.player.x * T, s.player.y * T, now);
    const spots: LightSpot[] = [
      { x: pl.x, y: pl.y, r: 230, power: 0.9 },
      { x: 1.5 * T, y: 1.2 * T, r: 140, flicker: 0.3 },
      { x: 14.5 * T, y: 1.2 * T, r: 140, flicker: 0.3 },
      { x: 1.5 * T, y: 10.8 * T, r: 120, flicker: 0.3 },
      { x: 14.5 * T, y: 10.8 * T, r: 120, flicker: 0.3 },
    ];
    for (const f of s.fires) spots.push({ x: f.x * T, y: f.y * T, r: 70, flicker: 0.5 });
    for (const b of this.bolts) if (now - b.t < 120) spots.push({ x: b.x2, y: b.y2, r: 160 });
    for (const d of s.doors) spots.push({ x: (d.x + 0.5) * T, y: 0.8 * T, r: 110, power: 0.8 });
    this.light.draw(ctx, 0, 0, W * T, H * T, s.boss ? 0.3 : 0.18, '#0a0818', spots, now);
    this.fl.draw(ctx, 0, 0);
    ctx.restore();
    // 被弾の赤い縁
    const hk = clamp01(1 - (now - this.hurtT) / 400);
    if (hk > 0) {
      const g = ctx.createRadialGradient(BX + (W * T) / 2, BY + (H * T) / 2, 180, BX + (W * T) / 2, BY + (H * T) / 2, 470);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,20,20,${0.45 * hk})`);
      ctx.fillStyle = g;
      ctx.fillRect(BX, BY, W * T, H * T);
    }
    // 体力が少ない時は縁が脈打つ
    if (s.player.hp / s.player.maxHp < 0.3 && !s.over) {
      ctx.strokeStyle = `rgba(255,40,40,${0.35 + 0.25 * Math.sin(now / 180)})`;
      ctx.lineWidth = 6;
      ctx.strokeRect(BX + 3, BY + 3, W * T - 6, H * T - 6);
    }
    this.drawTop(s);
    this.drawPanel(s, now);
    this.drawLegendBar();
    // 節目の帯
    const bn = this.banners.get(now, 2000, 4000, s.tick * 100);
    if (bn) {
      const k = bn.k;
      const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
      const a = k > 0.8 ? (1 - k) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      const by = BY + (s.player.y < 6 ? 400 : 120);
      ctx.fillRect(BX, by, W * T, 52);
      ctx.font = `bold ${Math.round(24 * pop)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#000';
      const txt = bn.b.n > 1 ? `${bn.b.text} ×${bn.b.n}` : bn.b.text;
      ctx.strokeText(txt, BX + (W * T) / 2, by + 26);
      ctx.fillStyle = bn.b.color;
      ctx.fillText(txt, BX + (W * T) / 2, by + 26);
      ctx.restore();
    }
    if (s.phase === 'pick') this.drawPick(s, now);
    else this.cards = [];
    if (s.over) this.drawEnd(s);
  }

  private drawRoom(s: GameState, now: number): void {
    const ctx = this.ctx;
    const sp = s.spike;
    const warn = sp.phase >= sp.period - sp.up - sp.warn && sp.phase < sp.period - sp.up;
    const up = sp.phase >= sp.period - sp.up;
    const wk = warn ? (sp.phase - (sp.period - sp.up - sp.warn)) / sp.warn : 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const px = x * T;
        const py = y * T;
        const border = x === 0 || y === 0 || x === W - 1 || y === H - 1;
        if (border) {
          tileRock(ctx, px, py, T, x, y, '#4a4450');
          continue;
        }
        tileFloor(ctx, px, py, T, x, y);
        // 闘技場の砂色の石畳（土・石の柱と見分ける）
        ctx.fillStyle = (x + y) % 2 ? 'rgba(200,170,120,0.22)' : 'rgba(200,170,120,0.16)';
        ctx.fillRect(px, py, T, T);
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1);
        // 床の模様（闘技場の石畳）
        if (hash01(x, y, 3) < 0.12) {
          ctx.fillStyle = 'rgba(0,0,0,0.12)';
          ctx.fillRect(px + 6, py + 6, T - 12, T - 12);
        }
        const v = s.tiles[y]?.[x];
        if (v === 1) {
          drawShadow(ctx, px + T / 2, py + T + 2, T * 0.9, 0.4);
          tileRock(ctx, px, py, T, x, y, '#7a7280');
          // 柱の頭
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(px + 3, py + 3, T - 6, 6);
        } else if (v === 2) drawSpikeTile(ctx, px, py, T, up ? 'up' : warn ? 'warn' : 'down', wk);
      }
    // 松明
    for (const [tx, ty] of [
      [1.5, 0.6],
      [14.5, 0.6],
    ]) {
      const fx = tx * T;
      const fy = ty * T;
      ctx.fillStyle = '#5a3a1a';
      ctx.fillRect(fx - 3, fy, 6, 14);
      ctx.fillStyle = `rgba(255,${150 + Math.sin(now / 90 + tx) * 40},40,0.9)`;
      ctx.beginPath();
      ctx.ellipse(fx, fy - 2, 6, 10 + Math.sin(now / 70 + tx) * 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // 扉（上の壁）
    const open = s.phase === 'doors';
    const doors = s.doors.length ? s.doors : [];
    // 戦っている間も、次の扉の報酬を薄く見せる（v0.2.0、doorsEarly）。先に「どこへ行くか」を考えられる
    if (!doors.length && s.nextDoors?.length) {
      for (const d of s.nextDoors) {
        drawDoorArch(ctx, d.x * T, 0, T, false, null, now);
        ctx.save();
        ctx.globalAlpha = 0.5 + 0.08 * Math.sin(now / 400 + d.x);
        drawRewardIcon(ctx, d.x * T + 10, T * 1.1, T - 20, d, now);
        if (d.elite) drawSkull(ctx, d.x * T + T - 6, T * 1.15, 7);
        ctx.restore();
      }
    } else if (!doors.length) for (const x of [5, 11]) drawDoorArch(ctx, x * T, 0, T, false, null, now);
    for (const d of doors) {
      drawDoorArch(ctx, d.x * T, 0, T, open, d, now);
      // 報酬の印は扉の上に浮かべる（盤面の上の HUD に重ねない＝扉の手前）
      const bob = Math.sin(now / 300 + d.x) * 3;
      drawRewardIcon(ctx, d.x * T + 6, T * 1.05 + bob, T - 12, d, now);
      if (d.elite) drawSkull(ctx, d.x * T + T - 4, T * 1.1 + bob, 8);
      if (open) {
        ctx.save();
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000';
        const label = d.boss ? '門番' : d.reward === 'boon' && d.elem ? ELEM_JA[d.elem] : d.reward === 'heal' ? '泉' : d.reward === 'forge' ? '鍛錬' : '欠片';
        ctx.fillRect(d.x * T - 8, T * 2.05 + bob, T + 16, 16);
        ctx.fillStyle = d.elite ? '#ffb070' : '#e8eef8';
        ctx.fillText(label + (d.elite ? '・強' : ''), d.x * T + T / 2, T * 2.05 + bob + 12);
        ctx.restore();
      }
    }
    // 次の波の出る所
    for (const m of s.spawnMarks) {
      const k = 1 - m.t / 9;
      ctx.save();
      ctx.translate(m.x * T, m.y * T);
      ctx.rotate(now / 200);
      ctx.strokeStyle = m.kind === 'boss' ? '#ff4a4a' : '#c88aff';
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.5 + 0.5 * k;
      ctx.beginPath();
      ctx.arc(0, 0, 8 + k * (m.kind === 'boss' ? 40 : 16), 0, Math.PI * 1.5);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawHazards(s: GameState, now: number): void {
    const ctx = this.ctx;
    for (const h of s.hazards) {
      const k = 1 - h.t / h.total; // 0→1 で迫る
      ctx.save();
      const x = h.x * T;
      const y = h.y * T;
      const hot = h.t <= 2;
      // v0.2.0: 残りが長いほど黄色、短いほど赤。重なった時に「どれが先か」が色で分かる
      const g = Math.round(200 * clamp01(h.t / 12));
      const edge = hot ? '#ff3a3a' : `rgb(255,${60 + g},${40 + Math.round(g * 0.2)})`;
      if (h.kind === 'ring') {
        ctx.fillStyle = `rgba(255,${hot ? 40 : 90},60,${0.12 + 0.18 * k})`;
        ctx.beginPath();
        ctx.arc(x, y, h.r * T, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = edge;
        ctx.lineWidth = 2;
        ctx.setLineDash(h.src < 0 ? [6, 4] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        // 内側から満ちる輪（満ちたら当たる）
        ctx.fillStyle = `rgba(255,60,40,${0.35 + 0.2 * k})`;
        ctx.beginPath();
        ctx.arc(x, y, h.r * T * k, 0, Math.PI * 2);
        ctx.fill();
        if (h.src < 0) {
          // 落ちてくる玉の影
          ctx.fillStyle = 'rgba(160,80,255,0.8)';
          ctx.beginPath();
          ctx.arc(x, y - (1 - k) * 80, 6 + k * 4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (h.kind === 'arc') {
        const a0 = Math.atan2(h.ay, h.ax);
        ctx.fillStyle = `rgba(255,${hot ? 40 : 100},60,${0.15 + 0.2 * k})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, h.r * T, a0 - h.w, a0 + h.w);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = edge;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = `rgba(255,60,40,${0.4})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, h.r * T * k, a0 - h.w, a0 + h.w);
        ctx.closePath();
        ctx.fill();
      } else {
        const a0 = Math.atan2(h.ay, h.ax);
        ctx.translate(x, y);
        ctx.rotate(a0);
        const wpx = h.w * T;
        if (h.fire === 'arrow') {
          ctx.strokeStyle = `rgba(255,${hot ? 60 : 200},80,${0.4 + 0.5 * k})`;
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(h.r * T, 0);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = `rgba(255,60,40,${0.12 + 0.25 * k})`;
          ctx.fillRect(0, -wpx, h.r * T, wpx * 2);
          ctx.strokeStyle = edge;
          ctx.lineWidth = 2;
          ctx.strokeRect(0, -wpx, h.r * T, wpx * 2);
          // 矢印
          ctx.fillStyle = 'rgba(255,200,180,0.6)';
          for (let i = 1; i < h.r; i += 1.5) {
            const ax = i * T + ((now / 6) % (1.5 * T));
            if (ax > h.r * T) continue;
            ctx.beginPath();
            ctx.moveTo(ax, -wpx * 0.5);
            ctx.lineTo(ax + 12, 0);
            ctx.lineTo(ax, wpx * 0.5);
            ctx.fill();
          }
        }
      }
      ctx.restore();
      // 当たるまでの秒（1秒を切ったら）。輪と扇の真ん中に
      if (h.fire === 'hit' && h.t <= 10 && h.t > 0) {
        ctx.save();
        ctx.font = `bold ${hot ? 16 : 13}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.fillStyle = edge;
        const tx = h.kind === 'arc' ? x + h.ax * h.r * T * 0.55 : x;
        const ty = (h.kind === 'arc' ? y + h.ay * h.r * T * 0.55 : y) + 5;
        const txt = (h.t / 10).toFixed(1);
        ctx.strokeText(txt, tx, ty);
        ctx.fillText(txt, tx, ty);
        ctx.restore();
      }
    }
  }

  private drawFires(s: GameState, now: number): void {
    const ctx = this.ctx;
    for (const f of s.fires) {
      const x = f.x * T;
      const y = f.y * T;
      const a = clamp01(f.t / 8);
      ctx.save();
      ctx.globalAlpha = a;
      for (let i = 0; i < 3; i++) {
        const ox = Math.sin(now / 90 + i * 2 + f.x) * 6;
        ctx.fillStyle = i === 0 ? '#ff5a1a' : i === 1 ? '#ffa03a' : '#ffe07a';
        ctx.beginPath();
        ctx.ellipse(x + ox, y - i * 4, 12 - i * 3, 14 - i * 3 + Math.sin(now / 60 + i) * 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawActors(s: GameState, now: number): void {
    const ctx = this.ctx;
    const items: { y: number; f: () => void }[] = [];
    const keys: (string | number)[] = ['p'];
    for (const e of s.enemies) {
      keys.push(e.id);
      const ip = this.interp.get(e.id, e.x * T, e.y * T, now);
      const look = ENEMY_LOOK[e.kind];
      items.push({
        y: ip.y,
        f: () => {
          const fl = this.flash.level(e.id, now, 110);
          const face = s.player.x >= e.x ? 1 : -1;
          drawShadow(ctx, ip.x, ip.y + look.size * 0.42, look.size * 0.7);
          const wind = e.state === 'windup' ? 1 - e.t / Math.max(1, 12) : 0;
          if (e.kind === 'boss') {
            drawBoss(ctx, ip.x, ip.y - 10, look.size, now, fl, e.state === 'windup' ? 1 : 0, e.hp < e.maxHp * TUNE.bossRage, face);
            // v0.3.0: 慣れた属性の盾（その色の六角の輪と字）
            if (e.resist) drawResist(ctx, ip.x, ip.y - 10, look.size, e.resist, now);
          }
          else if (e.kind === 'caster') drawCaster(ctx, ip.x, ip.y - 4, look.size, now + e.id * 100, fl, e.state === 'windup' ? 1 : 0);
          else
            drawEnemy(ctx, ip.x, ip.y - 4, look.size, e.kind === 'brute' ? 'brute' : e.kind === 'archer' ? 'archer' : 'grunt', look.color, face, {
              bob: ip.moving ? ip.walk : (now / 900 + e.id * 0.3) % 1,
              flash: fl,
              windup: e.state === 'windup' ? clamp01(wind + 0.3) : 0,
              lunge: e.state === 'recover' && e.t > 4 ? 1 : 0,
              squash: e.pt > 0 ? -0.2 : 0,
            });
          // 燃える・冷え・凍る
          if (e.burn > 0 && Math.random() < 0.35) this.ps.emit(ip.x + (Math.random() - 0.5) * 16, ip.y - 8, { count: 1, colors: ['#ff7a33', '#ffd24a'], speed: [20, 60], angle: -Math.PI / 2, spread: 0.6, life: [0.3, 0.5], size: [2, 4] });
          if (e.frozen > 0) {
            ctx.save();
            ctx.fillStyle = 'rgba(170,230,255,0.45)';
            ctx.strokeStyle = '#dff6ff';
            ctx.lineWidth = 2;
            const r = look.size * 0.5;
            ctx.beginPath();
            ctx.moveTo(ip.x - r, ip.y + r * 0.6);
            ctx.lineTo(ip.x - r * 0.8, ip.y - r);
            ctx.lineTo(ip.x + r * 0.2, ip.y - r * 1.2);
            ctx.lineTo(ip.x + r, ip.y - r * 0.5);
            ctx.lineTo(ip.x + r * 0.8, ip.y + r * 0.6);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          } else if (e.chill > 0) {
            ctx.save();
            ctx.fillStyle = 'rgba(143,227,255,0.25)';
            ctx.beginPath();
            ctx.arc(ip.x, ip.y - 4, look.size * 0.45, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            for (let i = 0; i < e.chill; i++) {
              ctx.fillStyle = ELEM_COLOR.ice;
              ctx.fillRect(ip.x - 10 + i * 7, ip.y - look.size * 0.6 - 12, 5, 5);
            }
          }
          // HP の帯
          if (e.hp < e.maxHp || e.elite) {
            const bw = e.kind === 'boss' ? 0 : look.size * 0.9;
            if (bw) {
              ctx.fillStyle = '#000';
              ctx.fillRect(ip.x - bw / 2 - 1, ip.y - look.size * 0.6 - 3, bw + 2, 6);
              ctx.fillStyle = e.elite ? '#ffb070' : '#ff5a5a';
              ctx.fillRect(ip.x - bw / 2, ip.y - look.size * 0.6 - 2, (bw * Math.max(0, e.hp)) / e.maxHp, 4);
            }
          }
          if (e.elite) drawSkull(ctx, ip.x + look.size * 0.45, ip.y - look.size * 0.6, 6);
        },
      });
    }
    const p = s.player;
    const ip = this.interp.get('p', p.x * T, p.y * T, now);
    items.push({
      y: ip.y,
      f: () => {
        drawShadow(ctx, ip.x, ip.y + 16, 26);
        if (p.dashT > 0 || p.iframes > 0) ctx.globalAlpha = p.dashT > 0 ? 0.55 : 0.75 + 0.25 * Math.sin(now / 40);
        const sw = clamp01(p.swingT / 3);
        drawPlayer(ctx, ip.x, ip.y - 6, 40, {
          face: p.fx >= 0 ? 1 : -1,
          body: '#3a7ad0',
          tool: 'sword',
          walk: ip.moving ? ip.walk : 0,
          swing: sw > 0 ? 1 - sw : 0,
          flash: this.flash.level('p', now, 160),
          idle: now,
          glow: p.charges > 0 && TUNE.dashOn ? 'rgba(140,220,255,0.18)' : null,
        });
        ctx.globalAlpha = 1;
        hereMarker(ctx, ip.x, ip.y + 18, T * 0.75, now, '#9ad8ff');
      },
    });
    this.interp.keep(keys);
    // 残像
    this.ghosts = this.ghosts.filter((g) => now - g.t < 220);
    for (const g of this.ghosts) {
      const a = clamp01(1 - (now - g.t) / 220);
      if (a <= 0 || a > 1) continue;
      ctx.save();
      ctx.globalAlpha = a * 0.4;
      drawPlayer(ctx, g.x, g.y - 6, 40, { face: g.fx, body: '#9ad8ff', tool: 'sword' });
      ctx.restore();
    }
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.f();
    // 狙いの線（マウス）
    if (this.hover && s.phase === 'fight') {
      const w = this.toWorld(this.hover.x, this.hover.y);
      ctx.save();
      ctx.strokeStyle = 'rgba(154,216,255,0.35)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(ip.x, ip.y);
      ctx.lineTo(w.x * T, w.y * T);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawShots(s: GameState, now: number): void {
    const ctx = this.ctx;
    for (const sh of s.shots) {
      const x = sh.x * T;
      const y = sh.y * T;
      ctx.save();
      if (sh.owner === 'enemy') {
        const a = Math.atan2(sh.vy, sh.vx);
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.strokeStyle = '#e8d8b0';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(8, 0);
        ctx.stroke();
        ctx.fillStyle = '#c8ccd4';
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.lineTo(6, -4);
        ctx.lineTo(6, 4);
        ctx.fill();
        ctx.fillStyle = '#ff5a5a';
        ctx.fillRect(-15, -3, 4, 6);
      } else {
        const col = sh.elem ? ELEM_COLOR[sh.elem] : '#e8eef8';
        const g = ctx.createRadialGradient(x, y, 1, x, y, 14);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.4, col);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, 14, 0, Math.PI * 2);
        ctx.fill();
        if (Math.random() < 0.6) this.ps.emit(x, y, { count: 1, colors: [col], speed: [10, 30], life: [0.2, 0.35], size: [2, 4] });
      }
      ctx.restore();
    }
    void now;
  }

  private drawFx(now: number): void {
    const ctx = this.ctx;
    // 振りの弧
    this.slashes = this.slashes.filter((q) => now - q.t < 180);
    for (const q of this.slashes) {
      const k = clamp01((now - q.t) / 180);
      const a0 = Math.atan2(q.fy, q.fx);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = q.big ? '#ffe9a0' : '#ffffff';
      ctx.lineWidth = q.big ? 7 : 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const r = PLAYER.reach * T * (0.8 + 0.2 * k);
      ctx.arc(q.x, q.y, r, a0 - PLAYER.arc * (1 - k * 0.3), a0 - PLAYER.arc + PLAYER.arc * 2 * Math.min(1, k * 2.5));
      ctx.stroke();
      ctx.restore();
    }
    // 雷の線
    this.bolts = this.bolts.filter((b) => now - b.t < 160);
    for (const b of this.bolts) {
      const k = clamp01((now - b.t) / 160);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = '#fff6a0';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#ffe14a';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      const n = 6;
      for (let i = 1; i < n; i++) {
        const t = i / n;
        const jx = (hash01(i, Math.floor(b.t), 1) - 0.5) * 18;
        const jy = (hash01(i, Math.floor(b.t), 2) - 0.5) * 18;
        ctx.lineTo(b.x + (b.x2 - b.x) * t + jx, b.y + (b.y2 - b.y) * t + jy);
      }
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
      ctx.restore();
    }
    // 広がる輪（突風・冷気・爆発・落ちた輪）
    this.rings = this.rings.filter((r) => now - r.t < r.max);
    for (const r of this.rings) {
      const k = clamp01((now - r.t) / r.max);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.4 + 0.6 * k), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawTop(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    ctx.save();
    ctx.fillStyle = '#16121e';
    ctx.fillRect(0, 0, VIEW_W, BY);
    ctx.font = 'bold 18px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = s.boss ? '#ff6a5a' : '#e8eef8';
    ctx.fillText(`部屋 ${s.room} / ${TUNE.rooms + 1}${s.boss ? ' 門番' : s.elite ? ' 強' : ''}`, 12, 23);
    // HP
    const hx = 180;
    ctx.fillStyle = '#000';
    ctx.fillRect(hx, 12, 260, 22);
    const k = Math.max(0, p.hp) / p.maxHp;
    ctx.fillStyle = k < 0.3 ? '#ff3a3a' : k < 0.6 ? '#ffb04a' : '#5ad06a';
    ctx.fillRect(hx + 2, 14, 256 * k, 18);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`HP ${Math.max(0, Math.round(p.hp))} / ${p.maxHp}${p.revives ? '  再起1' : ''}`, hx + 8, 23);
    // ダッシュ・投げ
    ctx.font = '14px sans-serif';
    let x = 460;
    for (let i = 0; i < p.maxCharges; i++) {
      ctx.fillStyle = i < p.charges ? '#9ad8ff' : '#2a3440';
      ctx.beginPath();
      ctx.moveTo(x + i * 18, 14);
      ctx.lineTo(x + i * 18 + 12, 23);
      ctx.lineTo(x + i * 18, 32);
      ctx.fill();
    }
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText('ダッシュ', x + p.maxCharges * 18 + 4, 23);
    x = 580;
    ctx.fillStyle = p.castCd <= 0 ? '#e8eef8' : '#6a7480';
    ctx.fillText(p.castCd <= 0 ? '投げ 可' : `投げ ${(p.castCd / 10).toFixed(1)}秒`, x, 23);
    ctx.fillStyle = '#ffb35a';
    ctx.fillText(`攻撃 ×${p.power.toFixed(2)}`, 690, 23);
    ctx.fillStyle = '#c89aff';
    ctx.fillText(`欠片 ${s.shardsRun}`, 800, 23);
    const left = s.enemies.length + s.spawnMarks.length;
    ctx.fillStyle = '#ffb070';
    ctx.fillText(s.phase === 'fight' ? `敵 ${left}  波 ${s.wave}/${s.waves}` : s.phase === 'doors' ? '扉を選ぶ（上の扉へ歩く）' : s.phase === 'pick' ? '3択から1つ' : '', 880, 23);
    ctx.restore();
  }

  private drawPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    const x0 = PANEL_X;
    ctx.save();
    ctx.fillStyle = '#16121e';
    ctx.fillRect(x0 - 6, BY, VIEW_W - x0 + 6, H * T);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8eef8';
    ctx.textBaseline = 'middle';
    ctx.fillText('枠（同じ枠は上書き）', x0, BY + 16);
    let y = BY + 34;
    for (const k of SLOTS) {
      const b = s.slots[k];
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(x0, y, 250, 44);
      drawElemIcon(ctx, x0 + 4, y + 4, 36, b?.elem ?? null, !b);
      ctx.fillStyle = '#cfd6e0';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(SLOT_JA[k], x0 + 48, y + 14);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = b ? ELEM_COLOR[b.elem] : '#6a7480';
      ctx.fillText(b ? fit(ctx, `${ELEM_JA[b.elem]} Lv${b.lv}  ${SLOT_DESC[k][b.elem]}`, 200) : '（空き）', x0 + 48, y + 32);
      y += 50;
    }
    // 組み合わせ
    const lv = elemLevels(s.slots);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8eef8';
    ctx.fillText(`組み合わせ（両方 Lv${TUNE.duoNeed} 以上）`, x0, y + 10);
    y += 26;
    ctx.font = '12px sans-serif';
    for (const d of DUOS) {
      const on = s.duos.includes(d.id);
      const a = Math.min(lv[d.a], TUNE.duoNeed);
      const b = Math.min(lv[d.b], TUNE.duoNeed);
      ctx.fillStyle = on ? (TUNE.duoOn ? '#ffd84a' : '#8a8060') : a + b > 0 ? '#9aa4b0' : '#4a5260';
      const mark = on ? '★' : '・';
      ctx.fillText(`${mark}${d.ja} ${ELEM_JA[d.a]}${a}/${TUNE.duoNeed}+${ELEM_JA[d.b]}${b}/${TUNE.duoNeed}`, x0, y);
      if (on) {
        ctx.fillStyle = '#c8b870';
        ctx.fillText(fit(ctx, d.desc, 236), x0 + 12, y + 15);
        y += 15;
      }
      y += 17;
    }
    // 扉の読み
    y += 6;
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8eef8';
    ctx.fillText(s.phase === 'doors' || s.phase === 'pick' ? '次の扉（その部屋を片付けた報酬）' : s.boss ? '門番' : 'この部屋を片付けた報酬', x0, y);
    y += 22;
    ctx.font = '13px sans-serif';
    if (s.phase === 'doors' || s.phase === 'pick') {
      for (const d of s.doors) {
        drawRewardIcon(ctx, x0, y - 11, 22, d, now);
        ctx.fillStyle = d.elite ? '#ffb070' : '#cfd6e0';
        const t = d.boss ? `門番 HP ${Math.round(TUNE.bossHp * TUNE.hpMul)}・突進/落ちる輪/呼ぶ` : d.reward === 'boon' && d.elem ? `強化: ${ELEM_JA[d.elem]}` : d.reward === 'heal' ? `泉: HP +${healAmount(s.player.hp, s.player.maxHp, d.elite)}` : d.reward === 'forge' ? `鍛錬: 攻撃 +${Math.round(TUNE.forge * (d.elite ? 1.6 : 1) * 100)}%` : `欠片 +${d.elite ? 8 : 4}`;
        ctx.fillText(fit(ctx, t + (d.elite ? '（強い部屋・報酬+1段）' : ''), 222), x0 + 28, y);
        y += 26;
        if (d.boss) {
          // v0.3.0: 門番の強さを事前に（勝てない敵は事前に分かるように）
          ctx.font = '12px sans-serif';
          ctx.fillStyle = '#ff9a8a';
          ctx.fillText(`HP ${Math.round(TUNE.bossRage * 100)}% で怒り（速く・呪い師を呼ぶ）`, x0 + 10, y);
          y += 17;
          if (TUNE.bossAdapt > 0) {
            ctx.fillStyle = '#ffd0a0';
            ctx.fillText(fit(ctx, `一番多く受けた属性に慣れる（×${(1 - TUNE.bossAdapt).toFixed(1)}）`, 240), x0 + 10, y);
            y += 17;
            const lvs = elemLevels(s.slots);
            const mix = (Object.keys(lvs) as Elem[]).filter((k) => lvs[k] > 0).length;
            ctx.fillStyle = mix >= 2 ? '#8cf5a8' : '#ff6a5a';
            ctx.fillText(mix >= 2 ? `今の属性 ${mix} 種＝慣れを替えて通せる` : '今の属性 1 種以下＝慣れると通りにくい', x0 + 10, y);
            y += 17;
          }
          ctx.font = '13px sans-serif';
        }
      }
    } else if (s.reward) {
      drawRewardIcon(ctx, x0, y - 11, 22, { reward: s.reward.kind, elem: s.reward.elem }, now);
      ctx.fillStyle = '#cfd6e0';
      ctx.fillText(s.reward.kind === 'boon' && s.reward.elem ? `強化: ${ELEM_JA[s.reward.elem]}（3択）` : s.reward.kind === 'heal' ? '泉' : s.reward.kind === 'forge' ? '鍛錬' : '欠片', x0 + 28, y);
      y += 26;
      if (s.nextDoors?.length) {
        ctx.font = 'bold 13px sans-serif';
        ctx.fillStyle = '#9aa4b8';
        ctx.fillText('その先の扉（片付けると開く）', x0, y);
        y += 20;
        ctx.font = '12px sans-serif';
        for (const d of s.nextDoors) {
          ctx.save();
          ctx.globalAlpha = 0.75;
          drawRewardIcon(ctx, x0 + 4, y - 9, 16, d, now);
          ctx.restore();
          ctx.fillStyle = d.elite ? '#d8a070' : '#a8b0c0';
          const t = d.reward === 'boon' && d.elem ? `強化: ${ELEM_JA[d.elem]}` : d.reward === 'heal' ? '泉' : d.reward === 'forge' ? '鍛錬' : '欠片';
          ctx.fillText(t + (d.elite ? '（強い部屋）' : ''), x0 + 26, y);
          y += 19;
        }
      }
    } else if (s.boss) {
      const b = s.enemies.find((e) => e.kind === 'boss');
      if (b) {
        ctx.fillStyle = '#000';
        ctx.fillRect(x0, y - 8, 250, 16);
        ctx.fillStyle = b.hp < b.maxHp * TUNE.bossRage ? '#ff3a2a' : '#c84a3a';
        ctx.fillRect(x0 + 2, y - 6, (246 * b.hp) / b.maxHp, 12);
        ctx.fillStyle = '#fff';
        ctx.font = '11px sans-serif';
        ctx.fillText(`門番 ${Math.max(0, b.hp)} / ${b.maxHp}${b.hp < b.maxHp * TUNE.bossRage ? ' 怒り' : ''}`, x0 + 6, y);
        if (b.resist) {
          ctx.font = 'bold 13px sans-serif';
          ctx.fillStyle = RESIST_COLOR[b.resist] ?? '#fff';
          ctx.fillText(`慣れ: ${RESIST_JA[b.resist] ?? b.resist} ×${(1 - TUNE.bossAdapt).toFixed(1)}——別の属性で叩く`, x0, y + 20);
        }
      }
    }
    ctx.restore();
  }

  private drawLegendBar(): void {
    const ctx = this.ctx;
    const y = BY + H * T + 6;
    ctx.save();
    ctx.fillStyle = '#100e16';
    ctx.fillRect(0, y - 6, VIEW_W, VIEW_H - y + 6);
    drawLegend(
      ctx,
      10,
      y,
      26,
      [
        { label: '自分', draw: (c, lx, ly, ls) => drawPlayer(c, lx + ls / 2, ly + ls / 2, ls * 0.9, { body: '#3a7ad0', tool: 'sword' }) },
        { label: ENEMY_JA.grunt, draw: (c, lx, ly, ls) => drawEnemy(c, lx + ls / 2, ly + ls / 2, ls * 0.9, 'grunt', ENEMY_LOOK.grunt.color) },
        { label: ENEMY_JA.archer, draw: (c, lx, ly, ls) => drawEnemy(c, lx + ls / 2, ly + ls / 2, ls * 0.9, 'archer', ENEMY_LOOK.archer.color) },
        { label: ENEMY_JA.brute, draw: (c, lx, ly, ls) => drawEnemy(c, lx + ls / 2, ly + ls / 2, ls, 'brute', ENEMY_LOOK.brute.color) },
        { label: ENEMY_JA.caster, draw: (c, lx, ly, ls) => drawCaster(c, lx + ls / 2, ly + ls / 2, ls * 0.9, 0, 0, 0) },
        { label: ENEMY_JA.boss, draw: (c, lx, ly, ls) => drawBoss(c, lx + ls / 2, ly + ls / 2 + 2, ls * 0.9, 0, 0, 0, false, 1) },
        { label: '柱', draw: (c, lx, ly, ls) => tileRock(c, lx, ly, ls, 1, 1, '#7a7280') },
        { label: '棘（光ると出る）', draw: (c, lx, ly, ls) => drawSpikeTile(c, lx, ly, ls, 'warn', 0.6) },
        { label: '予告（満ちたら当たる）', draw: (c, lx, ly, ls) => {
          c.fillStyle = 'rgba(255,90,60,0.35)';
          c.beginPath();
          c.arc(lx + ls / 2, ly + ls / 2, ls / 2, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#ff8a5a';
          c.stroke();
        } },
        { label: '強い部屋', draw: (c, lx, ly, ls) => drawSkull(c, lx + ls / 2, ly + ls / 2, ls * 0.35) },
        { label: '雷', draw: (c, lx, ly, ls) => drawElemIcon(c, lx, ly, ls, 'thunder') },
        { label: '炎', draw: (c, lx, ly, ls) => drawElemIcon(c, lx, ly, ls, 'fire') },
        { label: '氷', draw: (c, lx, ly, ls) => drawElemIcon(c, lx, ly, ls, 'ice') },
        { label: '風', draw: (c, lx, ly, ls) => drawElemIcon(c, lx, ly, ls, 'wind') },
        { label: '泉', draw: (c, lx, ly, ls) => drawRewardIcon(c, lx, ly, ls, { reward: 'heal', elem: null }, 0) },
        { label: '鍛錬', draw: (c, lx, ly, ls) => drawRewardIcon(c, lx, ly, ls, { reward: 'forge', elem: null }, 0) },
        { label: '欠片', draw: (c, lx, ly, ls) => drawRewardIcon(c, lx, ly, ls, { reward: 'shards', elem: null }, 0) },
      ],
      VIEW_W - 20,
    );
    ctx.restore();
  }

  private drawPick(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(BX, BY, W * T, H * T);
    const el = s.offers[0]?.elem;
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = el ? ELEM_COLOR[el] : '#fff';
    ctx.fillText(`${el ? ELEM_JA[el] : ''}の強化——1つ選ぶ（1〜3キー / タップ）`, BX + (W * T) / 2, BY + 70);
    this.cards = [];
    const cw = 220;
    const ch = 250;
    const gap = 24;
    const x0 = BX + (W * T - (cw * 3 + gap * 2)) / 2;
    s.offers.forEach((o, i) => {
      const x = x0 + i * (cw + gap);
      const y = BY + 110;
      const pop = easeOutBack(clamp01((now % 100000) / 300));
      ctx.save();
      ctx.translate(x + cw / 2, y + ch / 2);
      ctx.scale(pop, pop);
      ctx.translate(-cw / 2, -ch / 2);
      ctx.fillStyle = '#1e1a28';
      ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = o.newDuo ? '#ffd84a' : ELEM_COLOR[o.elem];
      ctx.lineWidth = o.newDuo ? 4 : 2;
      ctx.strokeRect(0, 0, cw, ch);
      drawElemIcon(ctx, cw / 2 - 30, 14, 60, o.elem);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`${i + 1}. ${SLOT_JA[o.slot]} ← ${ELEM_JA[o.elem]} Lv${o.lv}`, cw / 2, 96);
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#cfd6e0';
      wrap(ctx, SLOT_DESC[o.slot][o.elem], cw / 2, 122, cw - 20, 17);
      // v0.3.0: Lv3 の形を字で（Lv3 になるカードは光らせる）
      const l3d = TUNE.lv3Form ? LV3_DESC[o.slot][o.elem] : '';
      if (l3d) {
        ctx.font = o.lv >= 3 ? 'bold 12px sans-serif' : '11px sans-serif';
        ctx.fillStyle = o.lv >= 3 ? ELEM_COLOR[o.elem] : '#7a8494';
        ctx.fillText(fit(ctx, `${o.lv >= 3 ? '★Lv3 の形: ' : 'Lv3 で: '}${l3d}`, cw - 14), cw / 2, 176);
      }
      ctx.font = 'bold 13px sans-serif';
      if (o.prev && o.prev.elem !== o.elem) {
        ctx.fillStyle = '#ff8a6a';
        ctx.fillText(`上書き: ${ELEM_JA[o.prev.elem]} Lv${o.prev.lv} を捨てる`, cw / 2, 196);
      } else if (o.prev) {
        ctx.fillStyle = '#6cff9a';
        ctx.fillText(`段が上がる Lv${o.prev.lv} → Lv${o.lv}`, cw / 2, 196);
      } else {
        ctx.fillStyle = '#9ad8ff';
        ctx.fillText('空きの枠に入る', cw / 2, 196);
      }
      if (o.newDuo) {
        ctx.fillStyle = '#ffd84a';
        ctx.fillText(`★組み合わせ「${DUOS.find((d) => d.id === o.newDuo)!.ja}」がそろう`, cw / 2, 222);
      }
      ctx.restore();
      this.cards.push({ x, y, w: cw, h: ch, index: i });
    });
    ctx.restore();
  }

  private drawEnd(s: GameState): void {
    const ctx = this.ctx;
    const m = s.metrics;
    ctx.save();
    ctx.fillStyle = 'rgba(8,6,14,0.9)';
    ctx.fillRect(BX + 60, BY + 90, W * T - 120, 400);
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = m.win ? '#6cff9a' : '#ff6a6a';
    ctx.fillText(m.win ? 'ラン成功！' : `倒れた——部屋 ${s.room} / ${TUNE.rooms + 1}`, BX + (W * T) / 2, BY + 130);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#e8eef8';
    const lines = [
      `片付けた部屋 ${m.cleared}　撃破 ${m.kills}　かわした ${m.dodges}　受けたダメージ ${m.dmgTaken}`,
      `枠: ${SLOTS.map((k) => (s.slots[k] ? `${SLOT_JA[k]}=${ELEM_JA[s.slots[k]!.elem]}${s.slots[k]!.lv}` : `${SLOT_JA[k]}=—`)).join('  ')}`,
      `組み合わせ: ${s.duos.length ? s.duos.map((d) => DUOS.find((q) => q.id === d)!.ja).join('・') : 'なし'}（働いた ${m.duoProcs} 回）`,
      `属性のダメージ ${Math.round((100 * m.elemDmg) / Math.max(1, m.dmgDealt))}%　欠片 +${s.shardsRun}（次のランの強化へ）`,
      'R でもう一度（欠片は持ち越す）',
    ];
    lines.forEach((l, i) => ctx.fillText(l, BX + (W * T) / 2, BY + 165 + i * 28));
    // v0.3.0: 何で与えたか（入れた物の効果が見える）
    const by = Object.entries(m.dmgBy ?? {}).sort((a, b) => b[1] - a[1]);
    const tot = Math.max(1, by.reduce((a, b) => a + b[1], 0));
    const bx = BX + 120;
    let yy = BY + 165 + lines.length * 28;
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e8eef8';
    ctx.fillText('与えたダメージの内訳', bx, yy);
    yy += 10;
    for (const [k, v] of by.slice(0, 6)) {
      const w = ((W * T - 400) * v) / tot;
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(bx + 110, yy, W * T - 400, 14);
      ctx.fillStyle = RESIST_COLOR[k] ?? '#ffd84a';
      ctx.fillRect(bx + 110, yy, w, 14);
      ctx.fillStyle = '#cfd6e0';
      ctx.font = '12px sans-serif';
      ctx.fillText(k === 'duo' ? '組み合わせ' : RESIST_JA[k] ?? k, bx, yy + 11);
      ctx.fillText(`${Math.round((100 * v) / tot)}%（${v}）`, bx + 116 + w, yy + 11);
      yy += 19;
    }
    ctx.restore();
  }
}

/** 門番の慣れ・与ダメージの内訳の名前と色 */
const RESIST_JA: Record<string, string> = { thunder: '雷', fire: '炎', ice: '氷（冷え）', wind: '風', plain: '素の斬り', duo: '組み合わせ' };
const RESIST_COLOR: Record<string, string> = { ...ELEM_COLOR, plain: '#d8d8e0', duo: '#ffd84a' };

/** 門番の慣れの盾: 慣れた属性の色の六角の輪 */
function drawResist(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, key: string, t: number): void {
  const c = RESIST_COLOR[key] ?? '#fff';
  ctx.save();
  ctx.strokeStyle = c;
  ctx.globalAlpha = 0.55 + 0.25 * Math.sin(t / 180);
  ctx.lineWidth = 3;
  const r = s * 0.78;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) {
    const a = (i * Math.PI) / 3 + t / 1500;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 0.85;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#000';
  ctx.fillRect(cx - 34, cy - s * 0.95 - 9, 68, 16);
  ctx.fillStyle = c;
  ctx.fillText(`慣れ ${RESIST_JA[key] ?? key}`, cx, cy - s * 0.95 + 3);
  ctx.restore();
}

/** Lv3 で変わる形（lv3Form のとき。カード・帯に出す） */
export const LV3_DESC: Record<Slot, Record<Elem, string>> = {
  attack: { thunder: '跳ぶ雷が2体→4体', fire: '燃えた敵が倒れると爆ぜて周りに火', ice: '冷え2回で凍る（4→2）', wind: 'ぶつけた周りにも衝撃' },
  dash: { thunder: '雷が3体→5体・広く', fire: '火の跡が長く残る', ice: '冷気が広く2倍冷やす', wind: '突風が広い' },
  cast: { thunder: '跳ぶ雷が3体→5体', fire: '爆ぜる輪が広い', ice: '当たった周りも凍らせる', wind: '押し出す帯が太い' },
  body: { thunder: '雷が4回→2回ごと', fire: '', ice: '', wind: 'ダッシュ2回→3回' },
};

/** 枠×属性の効き目（カードと右の欄に出す） */
export const SLOT_DESC: Record<Slot, Record<Elem, string>> = {
  attack: { thunder: '当てると近くの2体へ雷が跳ぶ', fire: '当てると燃やす（3秒）', ice: '当てると冷やす。4回で凍り、凍った敵へ斬り×1.6', wind: '当てると吹き飛ばす。柱・壁にぶつけると大ダメージ' },
  dash: { thunder: '止まった所のまわり3体に雷', fire: '通り道に火を残す', ice: '出だしに冷気（まわりを冷やす）', wind: '止まった所で突風（まわりを吹き飛ばす）' },
  cast: { thunder: '当たると3体へ雷が跳ぶ', fire: '当たると爆ぜて燃やす', ice: '当たると凍らせる', wind: '前の帯の敵をまとめて押し出す' },
  body: { thunder: '4回当てるごとに雷が落ちる', fire: '燃えている敵へ与えるダメージ +40%', ice: '冷えた・凍った敵へ +25%、冷えた敵はもっと遅い', wind: 'ダッシュ2回・戻りが速い・1マス長い' },
};

/** 幅に収まらない字は … で切る */
function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function wrap(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, maxW: number, lh: number): void {
  let line = '';
  let yy = y;
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) {
      ctx.fillText(line, cx, yy);
      line = ch;
      yy += lh;
    } else line += ch;
  }
  if (line) ctx.fillText(line, cx, yy);
}

void shade;
