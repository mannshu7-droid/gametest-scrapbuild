import { CHAIN, COST, Game, PRODUCERS, TUNE } from '../core/game';
import {
  BUILD_KINDS,
  GLADE_JA,
  GOODS,
  GOOD_JA,
  GS,
  H,
  HEARTH,
  KIND_JA,
  REWARD_JA,
  W,
  type Building,
  type GameState,
  type Good,
  type Kind,
  type Order,
} from '../core/types';
import { drawCampfire, drawEnemy, drawLegend, drawMatIcon, drawPlayer, drawShadow, drawSkull, drawTree, hash01, shade, tileDirt, tileFog, tileGrass } from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, clamp01, easeOutBack, glowFrame, type LightSpot } from './juice';

export const T = 40;
export const BX = 20;
export const BY = 66;
export const VIEW_W = BX * 2 + W * T;
export const PANEL_Y = BY + H * T + 8;
export const VIEW_H = PANEL_Y + 262;

/** 道具（置く物）の並び: 1〜9 が建物（9 は倉庫）、0 が区画を開く */
export type Tool = Kind | 'open';
export const TOOLS: Tool[] = [...BUILD_KINDS, 'open'];

const ROOF: Record<Kind, string> = {
  hearth: '#c0392b',
  road: '#8a6a44',
  cutter: '#2f7d4a',
  pit: '#a0643c',
  gather: '#b0306a',
  saw: '#c8963c',
  kiln: '#b2442a',
  bake: '#d68a3a',
  fire: '#ff9a3c',
  depot: '#5a7fa8',
};

/** 品物の小さな絵 */
export function drawGood(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, g: Good): void {
  ctx.save();
  const u = s / 10;
  if (g === 'wood') drawMatIcon(ctx, cx - s / 2, cy - s / 2, s, 'wood');
  else if (g === 'clay') {
    ctx.fillStyle = '#b06a3c';
    ctx.strokeStyle = '#4a2810';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy + u, 4.5 * u, 3.3 * u, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,220,180,0.45)';
    ctx.beginPath();
    ctx.ellipse(cx - 1.5 * u, cy - 0.2 * u, 1.6 * u, 0.9 * u, -0.4, 0, Math.PI * 2);
    ctx.fill();
  } else if (g === 'berry') {
    ctx.fillStyle = '#3e8a3a';
    ctx.beginPath();
    ctx.ellipse(cx + 2 * u, cy - 3 * u, 2.4 * u, 1.2 * u, -0.5, 0, Math.PI * 2);
    ctx.fill();
    for (const [dx, dy] of [
      [-2, 1],
      [1.6, 1.4],
      [-0.2, -1.2],
    ]) {
      ctx.fillStyle = '#d0244a';
      ctx.strokeStyle = '#5a0a1a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx + dx * u, cy + dy * u, 2.1 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(cx + dx * u - 0.9 * u, cy + dy * u - 1 * u, 0.8 * u, 0.8 * u);
    }
  } else if (g === 'plank') {
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = i ? '#e0b46a' : '#c89850';
      ctx.strokeStyle = '#6a4a20';
      ctx.lineWidth = 1;
      ctx.fillRect(cx - 4.5 * u, cy - 2.6 * u + i * 2.8 * u, 9 * u, 2.4 * u);
      ctx.strokeRect(cx - 4.5 * u, cy - 2.6 * u + i * 2.8 * u, 9 * u, 2.4 * u);
    }
  } else if (g === 'brick') {
    ctx.fillStyle = '#b8442e';
    ctx.strokeStyle = '#4a120a';
    ctx.lineWidth = 1.2;
    ctx.fillRect(cx - 4.5 * u, cy - 2.5 * u, 9 * u, 5 * u);
    ctx.strokeRect(cx - 4.5 * u, cy - 2.5 * u, 9 * u, 5 * u);
    ctx.strokeStyle = 'rgba(255,200,170,0.5)';
    ctx.beginPath();
    ctx.moveTo(cx - 4.5 * u, cy);
    ctx.lineTo(cx + 4.5 * u, cy);
    ctx.moveTo(cx, cy - 2.5 * u);
    ctx.lineTo(cx, cy);
    ctx.stroke();
  } else {
    // パイ: 丸い焼き色に格子
    ctx.fillStyle = '#c8823a';
    ctx.strokeStyle = '#5a3210';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 4.6 * u, 3.6 * u, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#f0c070';
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) {
      ctx.moveTo(cx + i * 1.6 * u, cy - 3 * u);
      ctx.lineTo(cx + i * 1.6 * u, cy + 3 * u);
      ctx.moveTo(cx - 3.6 * u, cy + i * 1.4 * u);
      ctx.lineTo(cx + 3.6 * u, cy + i * 1.4 * u);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** 藪（木の実のなる低い木） */
function drawBush(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, now: number): void {
  const cx = x + s / 2;
  const cy = y + s * 0.58;
  drawShadow(ctx, cx, y + s * 0.88, s * 0.7, 0.3);
  const sway = Math.sin(now / 900 + tx * 1.7 + ty) * 1.2;
  for (const [dx, dy, r] of [
    [-0.18, 0.05, 0.22],
    [0.18, 0.06, 0.21],
    [0, -0.12, 0.24],
  ]) {
    ctx.fillStyle = shade('#3f8f3a', 0.85 + hash01(tx, ty, r * 10) * 0.3);
    ctx.strokeStyle = '#1c4a1a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx + dx * s + sway * (dy < 0 ? 1 : 0.4), cy + dy * s, r * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const a = hash01(tx, ty, i) * Math.PI * 2;
    const rr = 0.18 * s * hash01(ty, tx, i + 3);
    ctx.fillStyle = '#e0284e';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rr + sway * 0.6, cy - 0.04 * s + Math.sin(a) * rr, s * 0.055, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 粘土の沢（湿った赤土と水たまり） */
function drawClayTile(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, now: number): void {
  tileDirt(ctx, x, y, s, tx, ty);
  ctx.fillStyle = 'rgba(190,95,45,0.55)';
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = 'rgba(120,60,30,0.6)';
  for (let i = 0; i < 4; i++) ctx.fillRect(x + hash01(tx, ty, i) * (s - 8), y + hash01(ty, tx, i) * (s - 6), 8, 5);
  ctx.fillStyle = `rgba(140,190,220,${0.45 + 0.1 * Math.sin(now / 600 + tx)})`;
  ctx.beginPath();
  ctx.ellipse(x + s * 0.6, y + s * 0.62, s * 0.18, s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** 遺跡（崩れた石の柱） */
function drawRuin(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  drawShadow(ctx, x + s / 2, y + s * 0.9, s * 0.8, 0.35);
  ctx.fillStyle = '#8a8a9a';
  ctx.strokeStyle = '#2a2a3a';
  ctx.lineWidth = 1.5;
  ctx.fillRect(x + s * 0.18, y + s * 0.25, s * 0.22, s * 0.62);
  ctx.strokeRect(x + s * 0.18, y + s * 0.25, s * 0.22, s * 0.62);
  ctx.fillRect(x + s * 0.58, y + s * 0.48, s * 0.22, s * 0.4);
  ctx.strokeRect(x + s * 0.58, y + s * 0.48, s * 0.22, s * 0.4);
  ctx.fillStyle = '#6a6a7a';
  ctx.fillRect(x + s * 0.1, y + s * 0.18, s * 0.38, s * 0.1);
  ctx.fillStyle = '#7fd07a';
  ctx.fillRect(x + s * 0.2, y + s * 0.5, s * 0.06, s * 0.2);
}

/** 道（隣の道・焚き火とつながる向きに伸びる土の道） */
function drawRoad(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, link: [boolean, boolean, boolean, boolean], lit: boolean): void {
  const c = s / 2;
  const w = s * 0.42;
  ctx.fillStyle = lit ? '#b08a58' : '#8a7458';
  ctx.strokeStyle = '#5a4428';
  ctx.lineWidth = 1;
  const seg = (dx: number, dy: number) => {
    if (dx) ctx.fillRect(x + (dx > 0 ? c : 0), y + c - w / 2, c, w);
    else ctx.fillRect(x + c - w / 2, y + (dy > 0 ? c : 0), w, c);
  };
  ctx.beginPath();
  ctx.arc(x + c, y + c, w / 2, 0, Math.PI * 2);
  ctx.fill();
  if (link[0]) seg(1, 0);
  if (link[1]) seg(-1, 0);
  if (link[2]) seg(0, 1);
  if (link[3]) seg(0, -1);
  // 轍
  ctx.fillStyle = 'rgba(70,50,30,0.35)';
  ctx.fillRect(x + c - 2, y + c - 2, 4, 4);
  if (!lit) {
    ctx.strokeStyle = 'rgba(255,90,60,0.8)';
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(x + 4, y + 4, s - 8, s - 8);
    ctx.setLineDash([]);
  }
}

/** 小屋（屋根の色と看板の絵で種類を分ける） */
export function drawHut(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, kind: Kind, now: number, work = 0, dim = false): void {
  const cx = x + s / 2;
  const bottom = y + s * 0.92;
  drawShadow(ctx, cx, bottom, s * 0.85, 0.35);
  ctx.save();
  if (dim) ctx.globalAlpha = 0.55;
  const roof = ROOF[kind];
  if (kind === 'kiln') {
    // 窯: レンガのドームと火の口
    ctx.fillStyle = '#a64a32';
    ctx.strokeStyle = '#3a1208';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, bottom - s * 0.08, s * 0.38, Math.PI, 0);
    ctx.lineTo(cx + s * 0.38, bottom);
    ctx.lineTo(cx - s * 0.38, bottom);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,200,160,0.35)';
    for (let i = 1; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, bottom - s * 0.08, s * 0.38 * (i / 3), Math.PI, 0);
      ctx.stroke();
    }
    const fl = 0.6 + 0.4 * Math.sin(now / 90);
    ctx.fillStyle = work > 0 ? `rgba(255,${140 + 60 * fl},40,1)` : '#2a1008';
    ctx.beginPath();
    ctx.arc(cx, bottom - s * 0.06, s * 0.12, Math.PI, 0);
    ctx.fill();
  } else if (kind === 'pit') {
    // 粘土掘り: 穴と枠と桶
    ctx.fillStyle = '#3a2214';
    ctx.beginPath();
    ctx.ellipse(cx, bottom - s * 0.22, s * 0.34, s * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#7a5a30';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.34, bottom - s * 0.2);
    ctx.lineTo(cx - s * 0.2, bottom - s * 0.7);
    ctx.lineTo(cx + s * 0.2, bottom - s * 0.7);
    ctx.lineTo(cx + s * 0.34, bottom - s * 0.2);
    ctx.stroke();
    const k = work > 0 ? (Math.sin(now / 250) + 1) / 2 : 0.2;
    ctx.fillStyle = '#b06a3c';
    ctx.strokeStyle = '#3a1a08';
    ctx.lineWidth = 1;
    ctx.fillRect(cx - s * 0.08, bottom - s * (0.62 - 0.3 * k), s * 0.16, s * 0.14);
    ctx.strokeRect(cx - s * 0.08, bottom - s * (0.62 - 0.3 * k), s * 0.16, s * 0.14);
  } else if (kind === 'depot') {
    // 倉庫（運び先）: 横長の板の蔵・平たい屋根・前に積んだ木箱と旗
    const ww = s * 0.82;
    const wh = s * 0.42;
    ctx.fillStyle = '#8a9cb0';
    ctx.strokeStyle = '#1e2a38';
    ctx.lineWidth = 1.6;
    ctx.fillRect(cx - ww / 2, bottom - wh, ww, wh);
    ctx.strokeRect(cx - ww / 2, bottom - wh, ww, wh);
    ctx.strokeStyle = 'rgba(30,42,56,0.5)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(cx - ww / 2 + (ww * i) / 4, bottom - wh);
      ctx.lineTo(cx - ww / 2 + (ww * i) / 4, bottom);
      ctx.stroke();
    }
    ctx.fillStyle = roof;
    ctx.strokeStyle = '#1e2a38';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - ww / 2 - s * 0.06, bottom - wh);
    ctx.lineTo(cx - ww / 2 + s * 0.06, bottom - wh - s * 0.16);
    ctx.lineTo(cx + ww / 2 - s * 0.06, bottom - wh - s * 0.16);
    ctx.lineTo(cx + ww / 2 + s * 0.06, bottom - wh);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 大きな戸（開いている）
    ctx.fillStyle = '#2a1a0c';
    ctx.fillRect(cx - s * 0.12, bottom - s * 0.3, s * 0.24, s * 0.3);
    // 木箱（work＝荷が届いた直後は弾む）
    const hop = work > 0 ? Math.abs(Math.sin(now / 120)) * s * 0.04 : 0;
    for (const [ox, oy, sz] of [
      [-0.36, 0, 0.18],
      [-0.2, 0, 0.16],
      [-0.29, -0.16, 0.15],
    ] as const) {
      ctx.fillStyle = '#c8954a';
      ctx.strokeStyle = '#4a2a10';
      ctx.lineWidth = 1;
      const bx = cx + s * ox;
      const by = bottom + s * oy - s * sz - hop;
      ctx.fillRect(bx, by, s * sz, s * sz);
      ctx.strokeRect(bx, by, s * sz, s * sz);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + s * sz, by + s * sz);
      ctx.stroke();
    }
    // 旗（運び先の印）
    ctx.strokeStyle = '#3a2a1a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + ww / 2 - s * 0.06, bottom - wh - s * 0.14);
    ctx.lineTo(cx + ww / 2 - s * 0.06, bottom - wh - s * 0.5);
    ctx.stroke();
    const wv = Math.sin(now / 260) * s * 0.03;
    ctx.fillStyle = '#ffd84a';
    ctx.beginPath();
    ctx.moveTo(cx + ww / 2 - s * 0.06, bottom - wh - s * 0.5);
    ctx.lineTo(cx + ww / 2 + s * 0.16, bottom - wh - s * 0.44 + wv);
    ctx.lineTo(cx + ww / 2 - s * 0.06, bottom - wh - s * 0.36);
    ctx.closePath();
    ctx.fill();
  } else {
    // 壁
    const wall = kind === 'saw' ? '#d8b078' : kind === 'bake' ? '#e8d2a8' : '#b98a5a';
    ctx.fillStyle = wall;
    ctx.strokeStyle = '#3a2410';
    ctx.lineWidth = 1.6;
    const ww = s * 0.66;
    const wh = s * 0.4;
    ctx.fillRect(cx - ww / 2, bottom - wh, ww, wh);
    ctx.strokeRect(cx - ww / 2, bottom - wh, ww, wh);
    // 屋根
    ctx.fillStyle = roof;
    ctx.beginPath();
    ctx.moveTo(cx - ww / 2 - s * 0.08, bottom - wh);
    ctx.lineTo(cx, bottom - wh - s * 0.32);
    ctx.lineTo(cx + ww / 2 + s * 0.08, bottom - wh);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.moveTo(cx - ww / 2, bottom - wh - 1);
    ctx.lineTo(cx, bottom - wh - s * 0.3);
    ctx.lineTo(cx - s * 0.05, bottom - wh - 1);
    ctx.fill();
    // 戸
    ctx.fillStyle = '#4a2a12';
    ctx.fillRect(cx - s * 0.07, bottom - s * 0.22, s * 0.14, s * 0.22);
    if (kind === 'bake') {
      // 煙突と煙
      ctx.fillStyle = '#7a3a2a';
      ctx.fillRect(cx + s * 0.14, bottom - wh - s * 0.3, s * 0.1, s * 0.22);
      if (work > 0) {
        for (let i = 0; i < 3; i++) {
          const ph = ((now / 900 + i / 3) % 1);
          ctx.fillStyle = `rgba(230,230,230,${0.5 * (1 - ph)})`;
          ctx.beginPath();
          ctx.arc(cx + s * 0.19 + Math.sin(ph * 6) * 3, bottom - wh - s * 0.3 - ph * s * 0.4, 3 + ph * 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (kind === 'saw') {
      // 丸鋸
      const a = work > 0 ? now / 60 : 0;
      ctx.fillStyle = '#c8d0d8';
      ctx.strokeStyle = '#3a4048';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const r = i % 2 ? s * 0.1 : s * 0.13;
        const q = a + (i / 12) * Math.PI * 2;
        ctx.lineTo(cx + s * 0.24 + Math.cos(q) * r, bottom - s * 0.14 + Math.sin(q) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    // 看板（作る物の絵）
    const out: Partial<Record<Kind, Good>> = { cutter: 'wood', gather: 'berry', saw: 'plank', bake: 'pie' };
    const g = out[kind];
    if (g) {
      ctx.fillStyle = '#f4ead0';
      ctx.strokeStyle = '#3a2410';
      ctx.lineWidth = 1;
      ctx.fillRect(cx - s * 0.34, bottom - wh - s * 0.02, s * 0.24, s * 0.2);
      ctx.strokeRect(cx - s * 0.34, bottom - wh - s * 0.02, s * 0.24, s * 0.2);
      drawGood(ctx, cx - s * 0.22, bottom - wh + s * 0.08, s * 0.2, g);
    }
  }
  ctx.restore();
}

/** 見張りの篝火（石で囲った高い火と半径の輪） */
function drawWatchfire(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, now: number, dim: boolean): void {
  const cx = x + s / 2;
  const cy = y + s * 0.58;
  drawShadow(ctx, cx, y + s * 0.9, s * 0.7, 0.35);
  ctx.fillStyle = '#6a6a72';
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * s * 0.26, cy + s * 0.12 + Math.sin(a) * s * 0.1, s * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  // 柱
  ctx.fillStyle = '#5a3a1a';
  ctx.fillRect(cx - s * 0.05, cy - s * 0.42, s * 0.1, s * 0.5);
  if (!dim) drawCampfire(ctx, cx, cy - s * 0.42, s * 0.55, now / 1000, 0.9);
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private ps = new Particles(700);
  private fl = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private interp = new Interp(100, 3);
  private shInterp = new Interp(100, 3);
  private lastTick = -1;
  private hearthPulse = 0;
  private witherT = 0;
  /** カーソル（盤のマス） */
  cursor = { x: HEARTH.x, y: HEARTH.y + 2 };
  tool: Tool = 'cutter';
  /** 人がカーソルを動かした時刻（観戦中は出さない） */
  cursorT = -1e9;
  hover: { x: number; y: number } | null = null;
  failText = '';
  failT = 0;
  /** 道を2点で引く: 1点目（null＝まだ） */
  roadAnchor: { x: number; y: number } | null = null;
  /** 届けた後の戦績カード */
  private card: { tick: number; rep: number; heat: number; lv0: number; lv1: number; shadows: number; reward: string; t: number } | null = null;
  private lastLevel = 0;
  /** パネルのボタン（タップ判定に使う） */
  buttons: { x: number; y: number; w: number; h: number; act: string }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    this.ctx = canvas.getContext('2d')!;
  }

  reset(): void {
    this.ps.clear();
    this.fl.clear();
    this.banners.clear();
    this.lastTick = -1;
  }

  toTile(px: number, py: number): { x: number; y: number } | null {
    const x = Math.floor((px - BX) / T);
    const y = Math.floor((py - BY) / T);
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    return { x, y };
  }

  /** 1tick の出来事を拾って手応えにする */
  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    const px = (x: number) => (x + 0.5) * T;
    for (const e of s.events) {
      const x = px(e.x ?? 0);
      const y = px(e.y ?? 0);
      switch (e.type) {
        case 'made':
          if (e.g === 'wood') this.ps.emit(x, y, { count: 6, colors: ['#c89050', '#8a5a2a', '#e8c080'], speed: [40, 110], life: [0.3, 0.6], size: [2, 4], gravity: 260, shape: 'square' });
          else this.ps.emit(x, y - 8, { count: 5, colors: ['#fff6c0', '#ffd84a'], speed: [20, 70], life: [0.3, 0.6], size: [1.5, 3], shape: 'spark' });
          this.flash.hit('b' + e.x + ',' + e.y, now, 140);
          break;
        case 'arrive':
          // v0.3.0: 倉庫に着いた荷は倉庫の上に数字（焚き火なら焚き火の上）
          this.fl.addSum(px(e.x ?? HEARTH.x), px(e.y ?? HEARTH.y) - 22, 'g' + e.g + (e.x ?? 0) + ',' + (e.y ?? 0), e.n ?? 1, GOOD_COLOR[e.g!], 13, 0.8, 60, (v) => `+${Math.round(v)} ${GOOD_JA[e.g!]}`);
          if (e.x === HEARTH.x && e.y === HEARTH.y) this.hearthPulse = now;
          else this.flash.hit('b' + e.x + ',' + e.y, now);
          break;
        case 'place':
          this.ps.emit(x, y + 10, { count: 8, colors: ['#a08060', '#d0b890'], speed: [20, 60], life: [0.3, 0.7], size: [2, 4], shape: 'smoke', gravity: -20 });
          break;
        case 'built':
          this.ps.emit(x, y + 8, { count: 14, colors: ['#e0d0a0', '#fff'], speed: [30, 120], life: [0.4, 0.8], size: [2, 4], shape: 'square', gravity: 200, floor: y + 16 });
          this.fl.add(x, y - 18, '完成', '#cfe8ff', 12, 0.9);
          this.shake.add(0.05);
          break;
        case 'open':
          this.ps.emit(x, y, { count: 40, colors: ['#3f8f3a', '#7ac070', '#c8e0a0', '#e0e8f0'], speed: [60, 220], life: [0.5, 1.2], size: [2, 5], shape: 'square', gravity: 80, jitter: T });
          this.ps.emit(x, y, { count: 18, colors: ['#e8eef8', '#c8d0e0'], speed: [10, 50], life: [0.8, 1.6], size: [6, 12], shape: 'smoke', gravity: -10, jitter: T });
          this.fl.add(x, y - 10, e.v ? '危険な区画を開いた！ 敵意 +' + TUNE.dangerHeat : '切り開いた 敵意 +' + TUNE.openHeat, e.v ? '#ff9a7a' : '#d0f0c0', 13, 1.2);
          this.shake.add(e.v ? 0.35 : 0.15);
          break;
        case 'ruin':
          this.banners.push(`遺跡の宝: 評判 +${e.n}・板 +6`, '#ffd84a', 'ruin', now, at);
          break;
        case 'deliver': {
          const lvAfter = TUNE.hostOn ? Math.floor(s.host / 100) : 0;
          this.card = { tick: s.tick, rep: e.n ?? 0, heat: (e.n ?? 0) * TUNE.hostRep, lv0: this.lastLevel, lv1: lvAfter, shadows: lvAfter > this.lastLevel && lvAfter >= s.shadowLv ? (lvAfter - s.shadowLv + 1) * TUNE.rage : 0, reward: REWARD_JA[e.text as keyof typeof REWARD_JA], t: now };
          const hx = px(HEARTH.x);
          const hy = px(HEARTH.y);
          this.ps.emit(hx, hy - 10, { count: 30, colors: ['#ffd84a', '#ffec9a', '#fff'], speed: [80, 240], life: [0.5, 1.1], size: [2, 4], shape: 'spark', gravity: 160 });
          this.ps.emit(hx, hy, { count: 1, colors: ['#ffd84a'], speed: [0, 0], life: [0.6, 0.6], size: [60, 60], shape: 'ring' });
          this.fl.add(hx, hy - 30, `評判 +${e.n}`, '#ffd84a', 20, 1.4);
          this.fl.add(hx, hy - 8, `敵意 +${(e.n ?? 0) * TUNE.hostRep}`, '#c890ff', 13, 1.4);
          this.banners.push(`注文を届けた！ 評判 +${e.n}・苛立ち −${e.n} ／ 褒美: ${REWARD_JA[e.text as keyof typeof REWARD_JA]}`, '#ffd84a', 'deliver' + s.tick, now, at);
          this.shake.add(0.18);
          break;
        }
        case 'wither':
          this.ps.emit(x, y, { count: 24, colors: ['#5a2a7a', '#2a1040', '#8a6aa0'], speed: [30, 120], life: [0.6, 1.2], size: [3, 7], shape: 'smoke', gravity: -20 });
          this.ps.emit(x, y, { count: 12, colors: ['#a08040', '#6a5020'], speed: [40, 120], life: [0.6, 1.0], size: [2, 3], shape: 'square', gravity: 200 });
          this.fl.add(x, y - 18, `枯らされた（${KIND_JA[e.text as Kind]}）`, '#d08aff', 13, 1.3);
          this.shake.add(0.3);
          this.witherT = now;
          break;
        case 'dispel':
          if (e.v) {
            this.ps.emit(x, y, { count: 22, colors: ['#ffd84a', '#ff9a3c', '#fff'], speed: [60, 200], life: [0.3, 0.7], size: [2, 4], shape: 'spark' });
            this.fl.add(x, y - 14, '篝火が影を払った', '#ffcf70', 12, 1.0);
          } else this.ps.emit(x, y, { count: 10, colors: ['#3a2050', '#6a4a80'], speed: [10, 40], life: [0.6, 1.0], size: [4, 8], shape: 'smoke', gravity: -30 });
          break;
        case 'spawn':
          this.ps.emit(x, y, { count: 16, colors: ['#1a0a2a', '#4a2a6a'], speed: [20, 70], life: [0.6, 1.2], size: [5, 10], shape: 'smoke', gravity: -10 });
          break;
        case 'repair':
          this.ps.emit(x, y, { count: 14, colors: ['#9aff9a', '#fff'], speed: [30, 90], life: [0.4, 0.8], size: [2, 3], shape: 'spark', gravity: -40 });
          this.fl.add(x, y - 16, '直した', '#9aff9a', 12, 0.9);
          break;
        case 'level':
          if ((e.n ?? 0) > 0) {
            const lv = e.v ?? 0;
            this.banners.push(lv >= s.shadowLv ? `森の敵意 Lv${lv} — 影が ${(lv - s.shadowLv + 1) * TUNE.rage} 体出た！` : `森の敵意 Lv${lv}（作業が遅くなる）`, lv >= s.shadowLv ? '#d08aff' : '#c8b0ff', 'lv', now, at);
            this.shake.add(lv >= s.shadowLv ? 0.5 : 0.2);
          } else this.banners.push(`森が少し静まった（Lv${e.v}）`, '#9adfff', 'lv', now, at);
          break;
        case 'fail':
          this.failText = e.text ?? '';
          this.failT = now;
          break;
        case 'win':
          this.banners.push('開拓成功！ 女王が満足した', '#6cff9a', 'end', now, at);
          break;
        case 'lose':
          this.banners.push('女王の苛立ちが限界に…… 開拓地は取り上げられた', '#ff6a6a', 'end', now, at);
          break;
        case 'pause':
          this.fl.add(x, y - 16, e.v ? '止めた' : '動かした', '#cfe0ff', 12, 0.8);
          break;
      }
    }
    this.lastLevel = s.level;
  }

  draw(s: GameState, game: Game, now: number, dt: number): void {
    const ctx = this.ctx;
    this.ps.update(dt);
    this.fl.update(dt);
    this.shake.update(dt);
    ctx.fillStyle = '#10140e';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    const sh = this.shake.offset(now, 8);
    ctx.save();
    ctx.translate(BX + sh.x, BY + sh.y);
    ctx.beginPath();
    ctx.rect(0, 0, W * T, H * T);
    ctx.clip();
    this.drawTiles(s, now);
    this.drawBuildings(s, game, now);
    this.drawChains(s, game, now);
    this.drawCarriers(s, now);
    this.drawShadows(s, now);
    this.ps.draw(ctx, 0, 0);
    // 敵意が上がるほど森が暗くなる。焚き火・篝火・窯だけ明るい
    const spots: LightSpot[] = [{ x: (HEARTH.x + 0.5) * T, y: (HEARTH.y + 0.5) * T, r: 150 + 20 * Math.sin(now / 300), flicker: 0.3 }];
    for (const b of s.buildings) {
      if (b.kind === 'fire' && b.build === 0 && !b.wither) spots.push({ x: (b.x + 0.5) * T, y: (b.y + 0.2) * T, r: TUNE.fireR * T + 10, flicker: 0.4, power: 0.85 });
      if (b.kind === 'kiln' && b.phase === 'work') spots.push({ x: (b.x + 0.5) * T, y: (b.y + 0.8) * T, r: 50, flicker: 0.5 });
    }
    const dark = clamp01(0.08 + s.host / 600);
    this.light.draw(ctx, 0, 0, W * T, H * T, dark, '#0a0618', spots, now);
    if (now - this.cursorT < 6000) this.drawCursor(s, game, now);
    this.drawShadowLines(s);
    this.fl.draw(ctx, 0, 0);
    ctx.restore();
    // 枯らされた時の紫の縁
    const wk = clamp01(1 - (now - this.witherT) / 500);
    if (wk > 0) {
      ctx.strokeStyle = `rgba(190,90,255,${0.6 * wk})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(BX + 4, BY + 4, W * T - 8, H * T - 8);
    }
    this.drawTop(s, now);
    this.drawPanel(s, game, now);
    this.drawCard(now);
    // 節目の帯
    const bn = this.banners.get(now, 2200, 5000, s.tick * 100);
    if (bn) {
      const k = bn.k;
      const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
      ctx.save();
      ctx.globalAlpha = k > 0.8 ? (1 - k) / 0.2 : 1;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      const by = BY + 250;
      ctx.fillRect(BX, by, W * T, 50);
      ctx.font = `bold ${Math.round(19 * pop)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#000';
      const txt = bn.b.n > 1 ? `${bn.b.text} ×${bn.b.n}` : bn.b.text;
      ctx.strokeText(txt, BX + (W * T) / 2, by + 25, W * T - 16);
      ctx.fillStyle = bn.b.color;
      ctx.fillText(txt, BX + (W * T) / 2, by + 25, W * T - 16);
      ctx.restore();
    }
    if (s.over) this.drawEnd(s);
  }

  private drawTiles(s: GameState, now: number): void {
    const ctx = this.ctx;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const t = s.tiles[y * W + x];
        const px = x * T;
        const py = y * T;
        if (!t.open) {
          tileGrass(ctx, px, py, T, x, y);
          ctx.fillStyle = 'rgba(10,30,14,0.55)';
          ctx.fillRect(px, py, T, T);
          drawTree(ctx, px, py, T, x, y, Math.sin(now / 1100 + x * 0.7 + y) * 0.6);
          tileFog(ctx, px, py, T);
          continue;
        }
        tileGrass(ctx, px, py, T, x, y);
        if (t.t === 'tree') drawTree(ctx, px, py, T, x, y, Math.sin(now / 1100 + x * 0.7 + y) * 0.8);
        else if (t.t === 'clay') drawClayTile(ctx, px, py, T, x, y, now);
        else if (t.t === 'bush') drawBush(ctx, px, py, T, x, y, now);
        else if (t.t === 'ruin') drawRuin(ctx, px, py, T);
      }
    // 区画の境目と、開ける区画の中身（先に見せる）
    for (const g of s.glades) {
      const gx = g.gx * GS * T;
      const gy = g.gy * GS * T;
      if (g.open) {
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        ctx.strokeRect(gx + 0.5, gy + 0.5, GS * T - 1, GS * T - 1);
        continue;
      }
      if (!g.seen) continue;
      const pulse = 0.5 + 0.5 * Math.sin(now / 500 + g.gx + g.gy);
      glowFrame(ctx, gx + 3, gy + 3, GS * T - 6, GS * T - 6, g.danger ? '#ff6a5a' : '#cfe8ff', pulse * 0.6, true);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(gx + 10, gy + 12, GS * T - 20, GS * T - 24);
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = g.danger ? '#ffb0a0' : '#e8f4ff';
      ctx.fillText(GLADE_JA[g.kind].replace('（危険）', ''), gx + (GS * T) / 2, gy + 26, GS * T - 24);
      // 中身の数
      const items: [Good | 'tree', number][] = [];
      if (g.kind !== 'unknown') {
        items.push(['tree', g.trees]);
        if (g.clay) items.push(['clay', g.clay]);
        if (g.bush) items.push(['berry', g.bush]);
      }
      let ix = gx + (GS * T) / 2 - (items.length * 34) / 2 + 8;
      for (const [k, n] of items) {
        if (k === 'tree') {
          ctx.fillStyle = '#2f7d3a';
          ctx.beginPath();
          ctx.moveTo(ix, gy + 46);
          ctx.lineTo(ix + 7, gy + 60);
          ctx.lineTo(ix - 7, gy + 60);
          ctx.fill();
        } else drawGood(ctx, ix, gy + 54, 14, k);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(`${n}`, ix + 14, gy + 55);
        ix += 34;
      }
      if (g.danger) drawSkull(ctx, gx + (GS * T) / 2, gy + 78, 8);
      ctx.fillStyle = '#ffe9a8';
      ctx.font = '11px sans-serif';
      ctx.fillText(`木${s.openCost}で開く${g.danger ? ` 敵意+${TUNE.dangerHeat}` : ''}`, gx + (GS * T) / 2, gy + (g.danger ? 96 : 84), GS * T - 20);
    }
  }

  private drawBuildings(s: GameState, game: Game, now: number): void {
    const ctx = this.ctx;
    const roadAt = new Set(s.buildings.filter((b) => b.kind === 'road').map((b) => b.y * W + b.x));
    const isLink = (x: number, y: number) => roadAt.has(y * W + x) || (x === HEARTH.x && y === HEARTH.y);
    for (const b of s.buildings) {
      if (b.kind !== 'road') continue;
      drawRoad(ctx, b.x * T, b.y * T, T, [isLink(b.x + 1, b.y), isLink(b.x - 1, b.y), isLink(b.x, b.y + 1), isLink(b.x, b.y - 1)], game.linkLen(b.x, b.y) >= 0 || isLink(b.x, b.y));
    }
    for (const b of s.buildings) {
      if (b.kind === 'road') continue;
      const x = b.x * T;
      const y = b.y * T;
      if (b.kind === 'hearth') {
        const k = clamp01(1 - (now - this.hearthPulse) / 300);
        // 倉庫（小屋）と焚き火
        ctx.fillStyle = '#6a4a2a';
        ctx.fillRect(x + 2, y + T * 0.55, T - 4, T * 0.4);
        drawCampfire(ctx, x + T / 2, y + T * 0.55, T * (0.8 + 0.15 * k), now / 1000, 1);
        continue;
      }
      if (b.build > 0) {
        // 建設中: 足場と進み
        ctx.globalAlpha = 0.5;
        if (b.kind === 'fire') drawWatchfire(ctx, x, y, T, now, true);
        else drawHut(ctx, x, y, T, b.kind, now, 0, true);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#d0b080';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 6, y + T - 4);
        ctx.lineTo(x + 6, y + 8);
        ctx.moveTo(x + T - 6, y + T - 4);
        ctx.lineTo(x + T - 6, y + 8);
        ctx.moveTo(x + 6, y + T / 2);
        ctx.lineTo(x + T - 6, y + T / 2);
        ctx.stroke();
        const k = 1 - b.build / TUNE.buildT;
        ctx.fillStyle = '#000';
        ctx.fillRect(x + 4, y + 2, T - 8, 5);
        ctx.fillStyle = b.why === 'road' ? '#ff6a5a' : '#8ad0ff';
        ctx.fillRect(x + 4, y + 2, (T - 8) * k, 5);
        if (b.why === 'road') this.tag(x + T / 2, y + T - 6, '道がない', '#ff8a7a');
        continue;
      }
      const fk = this.flash.level('b' + b.x + ',' + b.y, now, 140);
      const sq = fk * 0.06;
      ctx.save();
      ctx.translate(x + T / 2, y + T);
      ctx.scale(1 - sq, 1 + sq);
      ctx.translate(-(x + T / 2), -(y + T));
      if (b.kind === 'fire') drawWatchfire(ctx, x, y, T, now, b.wither);
      else drawHut(ctx, x, y, T, b.kind, now, b.phase === 'work' ? 1 : 0, b.paused);
      ctx.restore();
      // 作業者（働いている間は小屋の前で振る）
      if (b.staffed && b.phase === 'work' && b.kind !== 'fire') {
        const swing = b.kind === 'cutter' || b.kind === 'pit' ? (now / 400) % 1 : 0;
        drawPlayer(ctx, x + T * 0.82, y + T * 0.72, T * 0.42, { face: -1, body: '#3a78c8', tool: b.kind === 'cutter' || b.kind === 'pit' ? 'pick' : undefined, swing, idle: now + b.id * 300 });
        // 進みの輪
        const per = game.period(b) * (1 + TUNE.lvSlow * s.level);
        // 1回の作業＋往復の運搬の秒（入れた物の効果が見えるように常に出す）
        const L = game.linkLen(b.x, b.y);
        const cyc = (per + 2 * Math.max(1, L - 1) * TUNE.carry) / 10;
        // v0.3.0: 屋根に重ならないよう、屋根の上（マスの上の縁）に出す
        this.tag(x + T / 2, y - 3, `${cyc.toFixed(1)}秒${L > 0 && game.toDepot(b) ? '・倉庫へ' : ''}`, game.chained(b) ? '#ffe08a' : '#dfe8ff');
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x + 7, y + 7, 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp01(b.work / per));
        ctx.stroke();
      }
      if (b.wither) {
        ctx.fillStyle = 'rgba(60,20,80,0.55)';
        ctx.fillRect(x + 2, y + 2, T - 4, T - 4);
        ctx.strokeStyle = '#c890ff';
        ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(x + 8 + i * 10, y + 8);
          ctx.quadraticCurveTo(x + 12 + i * 10, y + 20, x + 6 + i * 10, y + T - 6);
          ctx.stroke();
        }
        this.tag(x + T / 2, y + T - 4, '枯れた（F で直す）', '#e0b0ff');
      } else if (b.why === 'road') this.tag(x + T / 2, y + T - 4, '道がない', '#ff8a7a');
      else if (b.why === 'folk' && !b.staffed) this.tag(x + T / 2, y + T - 4, '人手なし', '#ffd08a');
      else if (b.why === 'input') this.tag(x + T / 2, y + T - 4, '材料待ち', '#ffd08a');
      else if (b.paused) this.tag(x + T / 2, y + T - 4, '止め中', '#b0c0d0');
    }
  }

  /** 鎖でつながった隣の小屋を金の線で結ぶ（隣り合うと作業 ×2） */
  private drawChains(s: GameState, game: Game, now: number): void {
    if (TUNE.chain <= 0) return;
    const ctx = this.ctx;
    const done = new Set<string>();
    ctx.save();
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (const b of s.buildings) {
      const want = CHAIN[b.kind];
      if (!want || b.build > 0 || b.wither) continue;
      for (const q of s.buildings) {
        if (q === b || !want.includes(q.kind) || q.build > 0 || q.wither || Math.abs(q.x - b.x) > 1 || Math.abs(q.y - b.y) > 1) continue;
        const key = Math.min(b.id, q.id) + ':' + Math.max(b.id, q.id);
        if (done.has(key)) continue;
        done.add(key);
        const ax = (b.x + 0.5) * T;
        const ay = (b.y + 0.62) * T;
        const bx = (q.x + 0.5) * T;
        const by = (q.y + 0.62) * T;
        // v0.3.0: 太く（暗い縁＋金の芯）
        ctx.strokeStyle = 'rgba(40,24,0,0.55)';
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.strokeStyle = `rgba(255,216,74,${0.6 + 0.3 * Math.sin(now / 300 + b.id)})`;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        // 流れる粒（つながっている感じ）
        const k = ((now / 900 + b.id * 0.37) % 1 + 1) % 1;
        ctx.fillStyle = '#fff2b0';
        ctx.beginPath();
        ctx.arc(ax + (bx - ax) * k, ay + (by - ay) * k, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    void game;
  }

  /** 届けた後の戦績カード（その注文で上がった敵意・段・出た影・褒美） */
  private drawCard(now: number): void {
    const c = this.card;
    if (!c) return;
    const age = (now - c.t) / 1000;
    if (age > 5) return;
    const ctx = this.ctx;
    const k = age < 0.25 ? easeOutBack(age / 0.25) : 1;
    const a = age > 4.4 ? (5 - age) / 0.6 : 1;
    const w = 210;
    const h = 92;
    const x = BX + W * T - w - 8;
    const y = BY + 8;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.translate(x + w, y);
    ctx.scale(k, k);
    ctx.translate(-w, 0);
    ctx.fillStyle = 'rgba(20,16,10,0.92)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffd84a';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(`届けた: 評判 +${c.rep}・苛立ち −${c.rep}`, 8, 6);
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#c890ff';
    ctx.fillText(`敵意 +${c.heat}  Lv${c.lv0} → Lv${c.lv1}`, 8, 26);
    ctx.fillStyle = c.shadows ? '#ff9ad0' : '#9adfa0';
    ctx.fillText(c.shadows ? `森が怒った: 影 ${c.shadows} 体` : '段を越えずに届けた（影なし）', 8, 44);
    ctx.fillStyle = '#e8e0c8';
    ctx.fillText(`褒美: ${c.reward}`, 8, 62);
    ctx.restore();
  }

  private tag(cx: number, y: number, text: string, color: string): void {
    const ctx = this.ctx;
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 6;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(cx - w / 2, y - 6, w, 12);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, y);
  }

  private drawCarriers(s: GameState, now: number): void {
    const ctx = this.ctx;
    const keys: number[] = [];
    for (const c of s.carriers) {
      // 片道の進み → 道のりの上の位置（往きは荷を持つ、帰りは空手）
      const back = c.t > c.len;
      const k = back ? 2 - c.t / c.len : c.t / c.len;
      const n = c.path.length / 2 - 1;
      const f = k * n;
      const i = Math.min(n - 1, Math.floor(f));
      const r = f - i;
      const ax = c.path[i * 2];
      const ay = c.path[i * 2 + 1];
      const bx = c.path[Math.min(n, i + 1) * 2];
      const by = c.path[Math.min(n, i + 1) * 2 + 1];
      const wx = (ax + (bx - ax) * r + 0.5) * T;
      const wy = (ay + (by - ay) * r + 0.5) * T;
      keys.push(c.id);
      const p = this.interp.get(c.id, wx, wy, now);
      drawShadow(ctx, p.x, p.y + T * 0.3, T * 0.32, 0.3);
      drawPlayer(ctx, p.x, p.y, T * 0.5, { face: p.face, body: '#3a78c8', walk: p.walk || (now / 400) % 1, idle: now });
      if (!back) drawGood(ctx, p.x, p.y - T * 0.38, T * 0.32, c.good);
    }
    this.interp.keep(keys);
  }

  private drawShadows(s: GameState, now: number): void {
    const ctx = this.ctx;
    const keys: number[] = [];
    for (const sh of s.shadows) {
      keys.push(sh.id);
      const p = this.shInterp.get(sh.id, (sh.x + 0.5) * T, (sh.y + 0.5) * T, now);
      // 影の尾
      ctx.fillStyle = 'rgba(30,10,50,0.35)';
      ctx.beginPath();
      ctx.ellipse(p.x - p.face * 8, p.y + 6, 14, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      const gnaw = sh.gnaw / TUNE.gnawT;
      drawEnemy(ctx, p.x, p.y, T * 0.62, 'runner', '#3a1a5a', p.face, { bob: (now / 500 + sh.id) % 1, lunge: gnaw > 0 ? (Math.sin(now / 80) + 1) / 2 : 0 });
      // 光る目
      ctx.fillStyle = '#e8a0ff';
      ctx.beginPath();
      ctx.arc(p.x + p.face * 4, p.y - 6, 2, 0, Math.PI * 2);
      ctx.fill();
      if (gnaw > 0) {
        ctx.strokeStyle = '#d08aff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * gnaw);
        ctx.stroke();
      }
      // 残りの命（森へ帰るまで）
      ctx.fillStyle = 'rgba(200,140,255,0.6)';
      ctx.fillRect(p.x - 10, p.y + 16, 20 * (1 - sh.age / TUNE.shadowLife), 2);
    }
    this.shInterp.keep(keys);
  }

  private drawCursor(s: GameState, game: Game, now: number): void {
    const ctx = this.ctx;
    const c = this.cursor;
    const x = c.x * T;
    const y = c.y * T;
    const pulse = 0.5 + 0.5 * Math.sin(now / 200);
    if (this.tool === 'open') {
      const gx = Math.floor(c.x / GS);
      const gy = Math.floor(c.y / GS);
      const g = s.glades[gy * 5 + gx];
      const ok = g && g.seen && !g.open && s.stock.wood >= s.openCost;
      glowFrame(ctx, gx * GS * T + 1, gy * GS * T + 1, GS * T - 2, GS * T - 2, ok ? '#9aff9a' : '#ff6a5a', pulse, false);
    } else {
      const why = game.canBuild(this.tool, c.x, c.y);
      const ok = !why;
      if (this.tool === 'fire') {
        ctx.strokeStyle = 'rgba(255,200,90,0.7)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x + T / 2, y + T / 2, TUNE.fireR * T, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (ok) {
        ctx.globalAlpha = 0.45 + 0.2 * pulse;
        if (this.tool === 'fire') drawWatchfire(ctx, x, y, T, now, false);
        else if (this.tool !== 'road') drawHut(ctx, x, y, T, this.tool, now, 0);
        ctx.globalAlpha = 1;
      }
      glowFrame(ctx, x + 1, y + 1, T - 2, T - 2, ok ? '#9aff9a' : '#ff6a5a', pulse, false);
      // 速さの見込み（木こり・摘み: 近くの木・藪の数）
      if (ok && PRODUCERS.includes(this.tool as Kind)) {
        // 置いた時の見込み: 1回の作業の秒（鎖の相手が隣にあれば ×2 の速さ）と、木こり・摘みは近くの木・藪の数
        const fake = { id: -1, kind: this.tool as Kind, x: c.x, y: c.y, build: 0, work: 0, phase: 'idle', why: '', wither: false, made: 0, staffed: true, paused: false } as Building;
        const per = game.period(fake) / 10;
        const ch = game.chained(fake);
        const n = this.tool === 'cutter' || this.tool === 'gather' ? ` ${this.tool === 'cutter' ? '木' : '藪'}${Math.round(game.countNear(c.x, c.y, 2, this.tool === 'cutter' ? 'tree' : 'bush'))}` : '';
        this.tag(x + T / 2, y - 6, `作業 ${per.toFixed(1)}秒${n}${ch ? ' 鎖×2' : ''}`, ch ? '#ffe08a' : '#e8ffd0');
        if (ch) {
          for (const q of s.buildings)
            if ((CHAIN[this.tool as Kind] ?? []).includes(q.kind) && Math.abs(q.x - c.x) <= 1 && Math.abs(q.y - c.y) <= 1) glowFrame(ctx, q.x * T + 2, q.y * T + 2, T - 4, T - 4, '#ffd84a', pulse, false);
        }
      } else if (!ok && why) this.tag(x + T / 2, y - 6, why, '#ffb0a0');
      // 道を2点で引く: 1点目から今のカーソルまで（横→縦）の下書き
      if (this.tool === 'road' && this.roadAnchor) {
        const cells = roadLine(this.roadAnchor, c);
        for (const q of cells) {
          const free = !game.canBuild('road', q.x, q.y);
          ctx.fillStyle = free ? 'rgba(220,200,140,0.45)' : 'rgba(255,90,80,0.25)';
          ctx.fillRect(q.x * T + 6, q.y * T + 6, T - 12, T - 12);
        }
        this.tag(x + T / 2, y + T + 6, `道 ${cells.filter((q) => !game.canBuild('road', q.x, q.y)).length} マス（もう一度で引く）`, '#ffe8b0');
      }
    }
  }

  /** 森の影の向かう先（点線） */
  private drawShadowLines(s: GameState): void {
    const ctx = this.ctx;
    for (const sh of s.shadows) {
      const t = s.buildings.find((b) => b.id === sh.target);
      if (!t) continue;
      ctx.strokeStyle = 'rgba(200,120,255,0.4)';
      ctx.setLineDash([4, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo((sh.x + 0.5) * T, (sh.y + 0.5) * T);
      ctx.lineTo((t.x + 0.5) * T, (t.y + 0.5) * T);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  /** 上の帯: 苛立ち・評判・敵意の3本 */
  private drawTop(s: GameState, now: number): void {
    const ctx = this.ctx;
    const bar = (x: number, y: number, w: number, label: string, k: number, color: string, text: string, warn = false) => {
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, w, 16);
      ctx.fillStyle = warn ? `rgba(255,60,60,${0.7 + 0.3 * Math.sin(now / 120)})` : color;
      ctx.fillRect(x, y, w * clamp01(k), 16);
      ctx.strokeStyle = '#555';
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 15);
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.fillText(`${label} ${text}`, x + 4, y + 8.5);
    };
    const w = W * T;
    bar(BX, 6, w * 0.48, '女王の苛立ち', s.imp / s.impMax, '#e06a3a', `${s.imp.toFixed(1)} / ${s.impMax}`, s.imp > s.impMax - 2.5);
    bar(BX + w * 0.52, 6, w * 0.48, '評判', s.rep / s.repWin, '#ffd84a', `${s.rep} / ${s.repWin}`);
    // 敵意: 段の線と、提出した時の見込み（先に見せる）
    const hx = BX;
    const hy = 28;
    const hw = w;
    const maxH = 500;
    ctx.fillStyle = '#000';
    ctx.fillRect(hx, hy, hw, 16);
    ctx.fillStyle = '#5a3a8a';
    ctx.fillRect(hx, hy, (hw * Math.min(s.hostBase, maxH)) / maxH, 16);
    ctx.fillStyle = '#a06ae0';
    ctx.fillRect(hx + (hw * Math.min(s.hostBase, maxH)) / maxH, hy, (hw * Math.min(s.heat, maxH - s.hostBase)) / maxH, 16);
    for (let l = 1; l < 5; l++) {
      const lx = hx + (hw * l * 100) / maxH;
      ctx.fillStyle = l >= s.shadowLv ? '#ff6a9a' : '#888';
      ctx.fillRect(lx - 1, hy - 2, 2, 20);
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(l >= s.shadowLv ? `Lv${l} 影` : `Lv${l}`, lx + 16, hy + 25);
    }
    // 届けられる注文の見込み
    for (const o of s.orders) {
      if (!o || !o.need.every((n) => s.stock[n.g] >= n.n)) continue;
      const after = s.host + s.repHeat * o.rep * s.heatMul;
      const ax = hx + (hw * Math.min(after, maxH)) / maxH;
      ctx.strokeStyle = `rgba(255,216,74,${0.6 + 0.4 * Math.sin(now / 200)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(hx + (hw * Math.min(s.host, maxH)) / maxH, hy + 1, ax - (hx + (hw * Math.min(s.host, maxH)) / maxH), 14);
      ctx.setLineDash([]);
    }
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff';
    ctx.fillText(`森の敵意 ${Math.round(s.host)}（Lv${s.level}）＝ 時間 ${Math.round(s.hostBase)} ＋ 熱 ${Math.round(s.heat)}（冷める）`, hx + 4, hy + 8.5);
  }

  /** 下の欄: 注文・品物・置く物・凡例 */
  private drawPanel(s: GameState, _game: Game, now: number): void {
    const ctx = this.ctx;
    this.buttons = [];
    const y0 = PANEL_Y;
    // 注文（2つ）と次の注文
    const cw = (W * T - 16) / 3;
    const card = (o: Order, i: number, isNext: boolean) => {
      const x = BX + i * (cw + 8);
      const ready = !isNext && o.need.every((n) => s.stock[n.g] >= n.n);
      ctx.fillStyle = isNext ? '#1a1a22' : ready ? '#2a2a12' : '#1e2218';
      ctx.fillRect(x, y0, cw, 92);
      ctx.strokeStyle = ready ? `rgba(255,216,74,${0.7 + 0.3 * Math.sin(now / 200)})` : isNext ? '#444' : '#556';
      ctx.lineWidth = ready ? 3 : 1;
      ctx.strokeRect(x + 0.5, y0 + 0.5, cw - 1, 91);
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isNext ? '#aaa' : '#ffd84a';
      ctx.fillText(isNext ? '次の注文（先に見える）' : `注文 ${i + 1}（${i === 0 ? 'Z' : 'X'} で届ける）`, x + 6, y0 + 11, cw - 10);
      let ny = y0 + 30;
      for (const n of o.need) {
        drawGood(ctx, x + 16, ny, 18, n.g);
        const have = s.stock[n.g];
        ctx.fillStyle = have >= n.n ? '#9aff9a' : '#fff';
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText(`${GOOD_JA[n.g]} ${Math.min(have, n.n)}/${n.n}`, x + 30, ny, cw - 36);
        ny += 20;
      }
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#ffe9a8';
      const mul = isNext ? 1 : s.heatMul;
      const why = isNext ? '' : [s.tick < TUNE.earlyT && TUNE.earlyMul !== 1 ? `序盤×${TUNE.earlyMul}` : '', s.tick - s.lastDeliver < TUNE.burstT && TUNE.burstMul !== 1 ? `続けて×${TUNE.burstMul}` : ''].filter(Boolean).join('・');
      ctx.fillStyle = why.includes('続けて') ? '#ffb0a0' : '#ffe9a8';
      ctx.fillText(`評判 +${o.rep}・敵意 +${Math.round(o.rep * s.repHeat * mul)}${why ? `（${why}）` : ''}`, x + 6, y0 + 72, cw - 10);
      ctx.fillStyle = '#9adfff';
      ctx.fillText(`褒美: ${REWARD_JA[o.reward]}`, x + 6, y0 + 85, cw - 10);
      if (ready) {
        const after = Math.floor((s.host + s.repHeat * o.rep * s.heatMul) / 100);
        const shadows = after >= s.shadowLv && after > s.level ? (after - Math.max(s.level, s.shadowLv - 1)) * TUNE.rage : 0;
        this.tag(x + cw / 2, y0 + 50, shadows > 0 ? `届けると Lv${after}・影 ${shadows} 体` : `届けても Lv${after}`, shadows > 0 ? '#ff9ad0' : '#c0ffc0');
        // v0.3.0: 待つと何秒で影なしで届けられるか（熱が冷める・序盤と続けての倍率が切れる）
        if (shadows > 0) {
          const w = safeWait(s, o.rep);
          this.tag(x + cw / 2, y0 + 62, w < 0 ? '待っても越える（篝火で守る）' : `あと ${Math.ceil(w / 10)} 秒待てば影なし`, w < 0 ? '#ffb0a0' : '#b0ffd0');
        }
        this.buttons.push({ x, y: y0, w: cw, h: 92, act: 'deliver' + i });
      }
    };
    s.orders.forEach((o, i) => o && card(o, i, false));
    card(s.next, 2, true);
    // 品物と人手
    let y = y0 + 102;
    let x = BX;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'left';
    for (const g of GOODS) {
      drawGood(ctx, x + 10, y + 9, 18, g);
      ctx.fillStyle = GOOD_COLOR[g];
      ctx.fillText(`${s.stock[g]}`, x + 22, y + 10);
      x += 64;
    }
    drawPlayer(ctx, x + 10, y + 8, 18, { body: '#3a78c8' });
    ctx.fillStyle = '#cfe0ff';
    ctx.fillText(`人手 ${s.busy}/${s.folk}`, x + 22, y + 10);
    // 置く物（1〜9）
    y += 26;
    const bw = (W * T - (TOOLS.length - 1) * 4) / TOOLS.length;
    TOOLS.forEach((t, i) => {
      const bx = BX + i * (bw + 4);
      const sel = this.tool === t;
      ctx.fillStyle = sel ? '#33402a' : '#1c1e1a';
      ctx.fillRect(bx, y, bw, 58);
      ctx.strokeStyle = sel ? '#9aff9a' : '#444';
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeRect(bx + 0.5, y + 0.5, bw - 1, 57);
      if (t === 'open') {
        ctx.fillStyle = '#2f7d3a';
        ctx.beginPath();
        ctx.moveTo(bx + bw / 2, y + 6);
        ctx.lineTo(bx + bw / 2 + 10, y + 26);
        ctx.lineTo(bx + bw / 2 - 10, y + 26);
        ctx.fill();
        ctx.strokeStyle = '#ffd84a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx + bw / 2 - 12, y + 28);
        ctx.lineTo(bx + bw / 2 + 12, y + 4);
        ctx.stroke();
      } else if (t === 'road') drawRoad(ctx, bx + bw / 2 - 14, y + 2, 28, [true, true, false, false], true);
      else if (t === 'fire') drawWatchfire(ctx, bx + bw / 2 - 14, y + 2, 28, now, false);
      else drawHut(ctx, bx + bw / 2 - 14, y + 2, 28, t, now, 0);
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.fillText(`${(i + 1) % 10} ${t === 'open' ? '区画を開く' : KIND_JA[t].replace(/（.*）/, '')}`, bx + bw / 2, y + 38, bw - 2);
      ctx.font = '9px sans-serif';
      ctx.fillStyle = '#ffe9a8';
      const cost = t === 'open' ? `木${s.openCost}` : GOODS.filter((g) => COST[t][g]).map((g) => `${GOOD_JA[g]}${COST[t][g]}`).join(' ');
      ctx.fillText(cost, bx + bw / 2, y + 50, bw - 2);
      this.buttons.push({ x: bx, y, w: bw, h: 58, act: 'tool' + i });
    });
    // 操作と失敗の字
    y += 66;
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#aab';
    ctx.fillText('矢印/WASD: カーソル ｜ Space・クリック: 置く/開く ｜ Z・X: 注文を届ける ｜ F: 直す ｜ P: 止める/動かす ｜ Del: 壊す', BX, y, W * T);
    if (performance.now() - this.failT < 1500 && this.failText) {
      ctx.fillStyle = '#ff9a8a';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`× ${this.failText}`, BX, y + 16);
    }
    // 凡例
    drawLegend(
      ctx,
      BX,
      y + 26,
      18,
      [
        { label: '人', draw: (c, lx, ly, sz) => drawPlayer(c, lx + sz / 2, ly + sz / 2, sz, { body: '#3a78c8' }) },
        { label: '森の影', draw: (c, lx, ly, sz) => drawEnemy(c, lx + sz / 2, ly + sz / 2, sz, 'runner', '#3a1a5a') },
        { label: '木', draw: (c, lx, ly, sz) => drawTree(c, lx, ly, sz, 1, 1) },
        { label: '藪', draw: (c, lx, ly, sz) => drawBush(c, lx, ly, sz, 1, 2, 0) },
        { label: '粘土', draw: (c, lx, ly, sz) => drawClayTile(c, lx, ly, sz, 2, 1, 0) },
        { label: '遺跡', draw: (c, lx, ly, sz) => drawRuin(c, lx, ly, sz) },
        { label: '霧の森', draw: (c, lx, ly, sz) => (drawTree(c, lx, ly, sz, 3, 3), tileFog(c, lx, ly, sz)) },
        { label: '篝火', draw: (c, lx, ly, sz) => drawWatchfire(c, lx, ly, sz, 0, false) },
        { label: '倉庫（運び先）', draw: (c, lx, ly, sz) => drawHut(c, lx, ly, sz, 'depot', 0, 0) },
      ],
      W * T,
    );
  }

  private drawEnd(s: GameState): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(BX + 60, BY + 150, W * T - 120, 220);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillStyle = s.win ? '#6cff9a' : '#ff6a6a';
    ctx.fillText(s.win ? '開拓成功！' : '開拓地は取り上げられた', BX + (W * T) / 2, BY + 186);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#fff';
    const m = s.metrics;
    const lines = [
      `評判 ${s.rep} / ${s.repWin}　時間 ${Math.floor(s.tick / 600)}分${Math.floor((s.tick % 600) / 10)}秒`,
      `届けた注文 ${m.delivered}・自分で敵意の段を上げた ${m.pushUps} 回`,
      `森の影 ${m.shadows} 体・枯らされた ${m.withered}・篝火が払った ${m.dispelled}`,
      `作った物: ` + GOODS.filter((g) => m.made[g]).map((g) => `${GOOD_JA[g]}${m.made[g]}`).join(' '),
      `開いた区画 ${m.glades}（危険 ${m.dangerGlades}）`,
      'R でもう一度（次の地図）',
    ];
    lines.forEach((l, i) => ctx.fillText(l, BX + (W * T) / 2, BY + 224 + i * 22, W * T - 140));
  }
}

const GOOD_COLOR: Record<Good, string> = { wood: '#e0b070', clay: '#e08a5a', berry: '#ff6a8a', plank: '#f0d090', brick: '#ff8a6a', pie: '#ffc070' };

export type { Building };

/** 2点の間の道（横に進んでから縦）。両端を含む */
/** 届けて影が出ない（段を越えない）まで待つ tick。120 秒待っても越えるなら -1 */
export function safeWait(s: GameState, rep: number): number {
  const decay = 1 - 1 / TUNE.heatTau;
  let heat = s.heat;
  for (let t = 0; t <= 1200; t++) {
    const tk = s.tick + t;
    const mul = (tk < TUNE.earlyT ? TUNE.earlyMul : 1) * (tk - s.lastDeliver < TUNE.burstT ? TUNE.burstMul : 1);
    const host = s.hostBase + TUNE.baseRate * t + heat;
    const lvNow = Math.floor(host / 100);
    const lvAfter = Math.floor((host + s.repHeat * rep * mul) / 100);
    if (lvAfter < s.shadowLv || lvAfter <= lvNow) return t;
    heat *= decay;
  }
  return -1;
}

export function roadLine(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const sx = Math.sign(b.x - a.x);
  const sy = Math.sign(b.y - a.y);
  let x = a.x;
  let y = a.y;
  out.push({ x, y });
  while (x !== b.x) {
    x += sx;
    out.push({ x, y });
  }
  while (y !== b.y) {
    y += sy;
    out.push({ x, y });
  }
  return out;
}
