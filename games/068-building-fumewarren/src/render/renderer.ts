import { COST, TUNE } from '../core/game';
import { DAY, DAYS, H, KIND_NAME, NIGHT_AT, STATUS_NAME, TIERS, W, idx, standRow, type Building, type GameState, type Kind, type Resident, type Status } from '../core/types';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, clamp01, easeOutBack, type LightSpot } from './juice';
import {
  drawAssignLine,
  drawBuildingTag,
  drawCooler,
  drawHatch,
  drawLegend,
  drawO2Machine,
  drawPipeCell,
  drawPlanter,
  drawPlayer,
  drawPurifier,
  drawScaffold,
  drawScrubber,
  drawShadow,
  drawSpring,
  drawStatusBadge,
  drawTreadwheel,
  drawVent,
  drawWorkerCount,
  hash01,
  tileDirt,
  tileRock,
  tileTunnel,
} from './sprites';

export const S = 34;
const BX = 8;
const BY = 50;
const PX = BX + W * S + 12;
export const CW = 1250;
export const CH = BY + H * S + 70;

/** 盤面の重ね表示（Tab で切り替え）: 混ぜ・酸素・CO2・温度 */
export type Overlay = 'mix' | 'o2' | 'co2' | 'heat';
const OVERLAY_NAME: Record<Overlay, string> = { mix: 'ふつう', o2: '酸素', co2: 'CO2', heat: '温度' };

const JOB_COLOR: Record<string, string> = { build: '#ffcc80', gen: '#fff176', tend: '#81c784', deepen: '#80d8ff' };
const JOB_NAME: Record<string, string> = { build: '建てる', gen: '踏み車', tend: '菜園の世話', deepen: '掘る', idle: '暇', flee: '逃げる', sleep: '眠る' };
const TRAIT_COLOR: Record<string, string> = { 早足: '#4fc3f7', 暑がり: '#ff8a65', 大食い: '#ffd54f', 肺が強い: '#81c784', 働き者: '#ba68c8' };
const BADGE: Partial<Record<Status, [string, string]>> = {
  noPipe: ['管', '#7d8796'],
  noWater: ['水', '#2f80d1'],
  noPower: ['電', '#d4a017'],
  hot: ['熱', '#e0452b'],
  pressure: ['圧', '#6a5acd'],
  dirtyFull: ['汚', '#8d6e3f'],
  noWorker: ['人', '#c2185b'],
};

export interface UiState {
  cx: number;
  cy: number;
  tool: Kind | 'pipe' | 'remove';
  overlay: Overlay;
  human: boolean;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private parts = new Particles(700);
  private floats = new Floaters();
  private interp = new Interp(100, 3);
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private spin = new Map<number, number>();
  /** 冷却器ごとの汲んだ熱の履歴（直近 10 秒の差を札に出す） */
  private coolHist = new Map<number, { tick: number; made: number }[]>();
  /** 優先度を変えた設備（bid → 変えた時刻）。線を太く出す */
  private prioAt = new Map<number, number>();
  private lastTick = -1;
  private hurtEdge = 0;
  private bgCache: HTMLCanvasElement | null = null;
  private bgKey = '';
  ui: UiState = { cx: 10, cy: standRow(1), tool: 'o2', overlay: 'mix', human: true };

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = CW;
    canvas.height = CH;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.spin.clear();
    this.prioAt.clear();
    this.lastTick = -1;
    this.bgCache = null;
  }

  /** 画面の座標 → マス */
  toCell(px: number, py: number): { x: number; y: number } {
    return { x: Math.floor((px - BX) / S), y: Math.floor((py - BY) / S) };
  }

  private cellPx(x: number, y: number): { x: number; y: number } {
    return { x: BX + x * S, y: BY + y * S };
  }

  /** 1 tick 進んだ後に出来事を拾って演出を足す */
  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    for (const e of s.events) {
      switch (e.type) {
        case 'built': {
          const p = this.cellPx(e.x, e.y);
          this.parts.emit(p.x + S / 2, p.y + S * 0.8, { count: 18, colors: ['#c8a46a', '#e8d3a0', '#8a6a40'], speed: [30, 120], angle: -Math.PI / 2, spread: 2.2, gravity: 260, life: [0.4, 0.9], size: [2, 4], floor: p.y + S });
          this.parts.emit(p.x + S / 2, p.y + S * 0.3, { count: 10, colors: ['#fff6c0', '#ffe082'], shape: 'spark', speed: [40, 140], life: [0.3, 0.6] });
          this.floats.add(p.x + S / 2, p.y - 6, `${KIND_NAME[e.kind]} 完成`, '#ffe082', 14);
          this.flash.hit('b' + e.bid, now, 260);
          this.shake.add(0.08);
          break;
        }
        case 'harvest': {
          const p = this.cellPx(e.x, e.y);
          this.parts.emit(p.x + S / 2, p.y + S * 0.4, { count: 10, colors: ['#66bb6a', '#a5d6a7', '#e53935'], speed: [30, 90], angle: -Math.PI / 2, spread: 1.6, gravity: 200, life: [0.5, 1], size: [2, 4] });
          this.floats.addMerge(p.x + S / 2, p.y - 4, '+1 食', '#a5d6a7', 13, 0.9, 40);
          break;
        }
        case 'died': {
          const p = this.cellPx(e.x, e.y);
          this.banners.push(`${e.name} が${e.cause}倒れた`, '#ff6b6b', 'died' + e.rid, now, at);
          this.parts.emit(p.x + S / 2, p.y + S * 0.4, { count: 22, colors: ['#ffffff', '#b0bec5'], shape: 'smoke', speed: [10, 50], angle: -Math.PI / 2, spread: 1.2, life: [0.8, 1.6], size: [4, 8] });
          this.shake.add(0.45);
          this.hurtEdge = 1;
          break;
        }
        case 'arrived':
          this.banners.push(`${e.name}（${e.trait}）が降りて来た`, '#9be7ff', 'arr' + e.rid, now, at);
          break;
        case 'offer':
          this.banners.push(`入りたい人: ${e.name}（${e.trait}）— Y で受け入れる`, '#ffe082', 'offer', now, at);
          break;
        case 'dawn':
          this.banners.push(`${e.day} 日目の朝　資材 +${e.mats}`, '#fff3c4', 'dawn', now, at);
          break;
        case 'dusk':
          this.banners.push(e.short ? `夜: 食事 ${e.ate} 人・${e.short} 人が食べられなかった` : `夜: みんなで食事（${e.ate} 人）・眠る`, e.short ? '#ff8a65' : '#c5cae9', 'dusk', now, at);
          break;
        case 'deepened':
          this.banners.push(`湧き水を掘り下げた（段 ${e.level}）: 水が増え、温かくなった`, '#80d8ff', 'deep', now, at);
          break;
        case 'gasp': {
          const p = this.cellPx(e.x, e.y);
          this.floats.addMerge(p.x + S / 2, p.y - 6, '息！', '#80d8ff', 13, 0.8, 30);
          this.hurtEdge = Math.max(this.hurtEdge, 0.5);
          break;
        }
        case 'placed': {
          const p = this.cellPx(e.x, e.y);
          this.parts.emit(p.x + S / 2, p.y + S / 2, { count: 5, colors: e.kind === 'pipe' ? ['#77b9ee'] : ['#ffe082'], speed: [20, 60], life: [0.2, 0.4], size: [2, 3] });
          if (e.kind !== 'pipe') this.floats.add(p.x + S / 2, p.y, `−${COST[e.kind as Exclude<Kind, 'spring'>]} 資材`, '#ffcc80', 12, 0.7);
          break;
        }
        case 'spill': {
          const p = this.cellPx(e.x, e.y);
          this.floats.addMerge(p.x + S / 2, p.y - 4, '汚水があふれた', '#c9a46a', 12, 1, 60);
          break;
        }
        case 'prio': {
          const p = this.cellPx(e.x, e.y);
          const recent = now - (this.prioAt.get(e.bid) ?? -1e9) < 1500;
          this.prioAt.set(e.bid, now);
          // 続けて変えた時は字を重ねない（線が太くなるだけ）
          if (!recent) this.floats.add(p.x + S / 2, p.y - 8, `優先 ${e.p}`, e.p >= 7 ? '#ffd54f' : e.p === 0 ? '#ff5252' : '#e0e0e0', 13, 0.8);
          break;
        }
        case 'fail':
          this.floats.add(BX + W * S * 0.5, BY + 30, e.text, '#ff8a80', 14, 0.9);
          break;
        default:
          break;
      }
    }
    // 動いている設備の粒子
    for (const b of s.buildings) {
      if (!b.built || b.status !== 'ok') continue;
      const p = this.cellPx(b.x, b.y);
      if (b.kind === 'o2' && s.tick % 4 === 0) this.parts.emit(p.x + S / 2, p.y - S * 0.3, { count: 1, colors: ['#bfefff', '#e0f7ff'], shape: 'circle', speed: [10, 25], angle: -Math.PI / 2, spread: 0.6, life: [0.8, 1.4], size: [2, 3.5], gravity: -20, drag: 1.5 });
      if (b.kind === 'cool' && s.tick % 5 === 0) this.parts.emit(p.x + S / 2, p.y + S * 0.4, { count: 1, colors: ['#e3f8ff'], shape: 'smoke', speed: [10, 30], life: [0.6, 1.0], size: [3, 6], drag: 2 });
      if (b.kind === 'scrub' && s.tick % 6 === 0) this.parts.emit(p.x + S / 2 + (hash01(s.tick, b.id) - 0.5) * S, p.y + S * 0.5, { count: 1, colors: ['#a5c46a'], shape: 'circle', speed: [10, 20], angle: Math.PI / 2, spread: 0.4, life: [0.4, 0.6], size: [2, 3] });
    }
    // 熱い所の陽炎・CO2 の澱み
    if (s.tick % 3 === 0) {
      for (let k = 0; k < 6; k++) {
        const x = 1 + Math.floor(hash01(s.tick, k, 3) * (W - 2));
        const y = 1 + Math.floor(hash01(s.tick, k, 5) * (H - 2));
        const i = idx(x, y);
        if (s.solid[i]) continue;
        const p = this.cellPx(x, y);
        if (s.temp[i] > 31) this.parts.emit(p.x + S / 2, p.y + S / 2, { count: 1, colors: ['rgba(255,140,80,0.5)', 'rgba(255,190,120,0.45)'], shape: 'smoke', speed: [8, 20], angle: -Math.PI / 2, spread: 0.5, life: [0.6, 1.1], size: [4, 7], gravity: -15 });
        else if (s.co2[i] > 0.7) this.parts.emit(p.x + S / 2, p.y + S * 0.8, { count: 1, colors: ['rgba(140,160,70,0.45)'], shape: 'smoke', speed: [4, 10], life: [1, 1.8], size: [6, 10], drag: 1 });
      }
    }
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    this.hurtEdge = Math.max(0, this.hurtEdge - dt * 0.8);
    ctx.save();
    ctx.fillStyle = '#0d0f13';
    ctx.fillRect(0, 0, CW, CH);
    const sh = this.shake.offset(now, 8);
    ctx.translate(sh.x, sh.y);
    this.drawBoard(s, now);
    ctx.restore();
    this.drawTop(s);
    this.drawPanel(s, now);
    this.drawLegendRow();
    this.drawBanner(s, now);
    if (this.hurtEdge > 0) {
      const g = ctx.createRadialGradient(BX + (W * S) / 2, BY + (H * S) / 2, H * S * 0.35, BX + (W * S) / 2, BY + (H * S) / 2, W * S * 0.62);
      g.addColorStop(0, 'rgba(120,200,255,0)');
      g.addColorStop(1, `rgba(200,40,40,${0.45 * this.hurtEdge})`);
      ctx.fillStyle = g;
      ctx.fillRect(BX, BY, W * S, H * S);
    }
    if (s.over) this.drawEnd(s);
  }

  // ───────────── 盤面 ─────────────

  private drawBg(s: GameState): HTMLCanvasElement {
    const key = s.seed + ':' + s.solid.join('');
    if (this.bgCache && this.bgKey === key) return this.bgCache;
    const cv = document.createElement('canvas');
    cv.width = W * S;
    cv.height = H * S;
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = idx(x, y);
        const px = x * S;
        const py = y * S;
        if (s.solid[i]) {
          if (y % 4 === 0 && y > 0 && y < H - 1 && x > 0 && x < W - 1) tileDirt(c, px, py, S, x, y);
          else tileRock(c, px, py, S, x, y, y === 0 ? '#5d5a55' : '#6d6862');
        } else {
          tileTunnel(c, px, py, S, x, y, s.shafts.includes(x), y % 4 === 1 && x % 5 === 0);
          // 床の縁の影
          if (s.solid[i + W]) {
            c.fillStyle = 'rgba(0,0,0,0.25)';
            c.fillRect(px, py + S - 4, S, 4);
          }
        }
      }
    this.bgCache = cv;
    this.bgKey = key;
    return cv;
  }

  private drawBoard(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.drawImage(this.drawBg(s), BX, BY);
    // 気体と熱の色
    const ov = this.ui.overlay;
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = idx(x, y);
        if (s.solid[i]) continue;
        const px = BX + x * S;
        const py = BY + y * S;
        const T = s.temp[i];
        const o = s.o2[i];
        const c = s.co2[i];
        if (ov === 'mix' || ov === 'heat') {
          const a = ov === 'heat' ? 0.75 : 0.5;
          if (T > 23) {
            ctx.fillStyle = `rgba(255,${Math.round(150 - Math.min(110, (T - 23) * 6))},40,${a * clamp01((T - 23) / 20)})`;
            ctx.fillRect(px, py, S, S);
          } else if (T < 19) {
            ctx.fillStyle = `rgba(80,170,255,${a * clamp01((19 - T) / 8)})`;
            ctx.fillRect(px, py, S, S);
          }
        }
        if (ov === 'mix' || ov === 'co2') {
          const a = ov === 'co2' ? 0.85 : 0.6;
          if (c > 0.1) {
            ctx.fillStyle = `rgba(120,145,55,${a * clamp01((c - 0.1) / 1.2)})`;
            ctx.fillRect(px, py, S, S);
          }
        }
        if (ov === 'mix' && o < 0.5) {
          ctx.fillStyle = `rgba(10,15,40,${0.9 * clamp01((0.5 - o) / 0.5)})`;
          ctx.fillRect(px, py, S, S);
        }
        if (ov === 'o2') {
          ctx.fillStyle = o >= 0.5 ? `rgba(80,180,255,${0.25 + 0.4 * clamp01((o - 0.5) / 1)})` : `rgba(220,60,60,${0.3 + 0.5 * clamp01((0.5 - o) / 0.5)})`;
          ctx.fillRect(px, py, S, S);
        }
        if (ov !== 'mix' && (x + y) % 2 === 0) {
          ctx.fillStyle = '#fff';
          ctx.font = '10px sans-serif';
          ctx.textAlign = 'center';
          const v = ov === 'o2' ? o.toFixed(2) : ov === 'co2' ? c.toFixed(2) : `${Math.round(T)}°`;
          ctx.fillText(v, px + S / 2, py + S / 2 + 3);
          ctx.textAlign = 'start';
        }
      }
    // 管
    const conn = this.netCells(s);
    const flow = (now / 900) % 1;
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = idx(x, y);
        if (!s.pipe[i]) continue;
        const links: [boolean, boolean, boolean, boolean] = [!!s.pipe[i - W], !!s.pipe[i + 1], !!s.pipe[i + W], !!s.pipe[i - 1]];
        drawPipeCell(ctx, BX + x * S, BY + y * S, S, links, conn[i] === 1 && s.net.fresh > 0.05, s.net.dirty > s.net.cap * 0.5, flow);
      }
    // 出入り口
    drawHatch(ctx, BX + s.hatch.x * S, BY + S, S, s.offer ? 0.6 + 0.4 * Math.sin(now / 200) : 0);
    // 設備
    for (const b of s.buildings) this.drawBuilding(s, b, now);
    // 住民
    const live = s.residents.filter((r) => r.alive);
    this.interp.keep(live.map((r) => r.id));
    this.drawAssignments(s, live, now);
    for (const r of live) this.drawResident(s, r, now);
    // 冷却器の札（下げた ℃・止まっている理由と秒）
    this.drawCoolerTags(s);
    // 倒れた住民の墓標
    for (const r of s.residents) {
      if (r.alive) continue;
      const px = BX + (r.x + 0.5) * S;
      const py = BY + (Math.round(r.y) + 1) * S;
      ctx.fillStyle = '#9e9e9e';
      ctx.fillRect(px - 2, py - 16, 4, 14);
      ctx.fillRect(px - 7, py - 12, 14, 4);
    }
    this.parts.draw(ctx, 0, 0);
    // 夜と地中の暗さ
    const dt = s.tick % DAY;
    const nightK = dt >= NIGHT_AT ? clamp01((dt - NIGHT_AT) / 40) * (dt > DAY - 30 ? clamp01((DAY - dt) / 30) : 1) : 0;
    const spots: LightSpot[] = [];
    for (const b of s.buildings) {
      if (!b.built) continue;
      const p = this.cellPx(b.x, b.y);
      spots.push({ x: p.x + S / 2 - BX, y: p.y + S * 0.3 - BY, r: S * (b.status === 'ok' ? 2.6 : 1.6), power: 0.9, flicker: b.kind === 'gen' ? 0.1 : 0 });
    }
    for (const r of live) spots.push({ x: (r.x + 0.5) * S, y: (r.y + 0.3) * S, r: S * 1.6, power: 0.8 });
    spots.push({ x: (s.hatch.x + 0.5) * S, y: S * 1.5, r: S * 3, power: 0.7 });
    this.light.draw(ctx, BX, BY, W * S, H * S, 0.22 + 0.45 * nightK, '#05060c', spots, now);
    // カーソル
    if (this.ui.human) {
      const u = this.ui;
      const p = this.cellPx(u.cx, u.cy);
      ctx.strokeStyle = `rgba(255,230,120,${0.6 + 0.4 * Math.sin(now / 160)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(p.x + 1, p.y + 1, S - 2, S - 2);
    }
    this.floats.draw(ctx, 0, 0);
  }

  /** 仕事の割り振り: 住民から仕事の設備への点線と、設備に来ている人数（優先度を変えた直後の 2.5 秒は太く） */
  private drawAssignments(s: GameState, live: Resident[], now: number): void {
    const ctx = this.ctx;
    const byId = new Map(s.buildings.map((b) => [b.id, b]));
    for (const r of live) {
      if (!r.job || r.state === 'sleep' || r.state === 'flee') continue;
      const b = byId.get(r.job.bid);
      if (!b) continue;
      const pos = this.interp.get(r.id, r.x, r.y, now);
      const p = this.cellPx(b.x, b.y);
      const strong = now - (this.prioAt.get(b.id) ?? -1e9) < 2500 || (this.ui.human && this.ui.cx === b.x && this.ui.cy === b.y);
      drawAssignLine(ctx, BX + (pos.x + 0.5) * S, BY + (pos.y + 0.35) * S, p.x + S / 2, p.y + S * 0.3, JOB_COLOR[r.job.kind] ?? '#fff', now, strong);
    }
    for (const b of s.buildings) {
      const n = s.est.workers?.[b.id] ?? 0;
      const wantsHands = !b.built || b.kind === 'gen' || b.kind === 'farm' || (b.kind === 'spring' && s.net.deepenWork > 0);
      if (!wantsHands || (n === 0 && b.status !== 'noWorker')) continue;
      const p = this.cellPx(b.x, b.y);
      const kind = !b.built ? 'build' : b.kind === 'gen' ? 'gen' : b.kind === 'farm' ? 'tend' : 'deepen';
      drawWorkerCount(ctx, p.x + 7, p.y - S * 0.18, n, JOB_COLOR[kind]);
    }
  }

  private netCells(s: GameState): Uint8Array {
    const seen = new Uint8Array(W * H);
    const sp = s.buildings.find((b) => b.kind === 'spring');
    if (!sp) return seen;
    const st = [idx(sp.x, sp.y)];
    seen[st[0]] = 1;
    while (st.length) {
      const i = st.pop()!;
      for (const j of [i + 1, i - 1, i + W, i - W]) if (j >= 0 && j < W * H && !seen[j] && s.pipe[j]) {
        seen[j] = 1;
        st.push(j);
      }
    }
    return seen;
  }

  private drawBuilding(s: GameState, b: Building, now: number): void {
    const ctx = this.ctx;
    const p = this.cellPx(b.x, b.y);
    const on = b.status === 'ok';
    if (b.kind !== 'spring') drawShadow(ctx, p.x + S / 2, p.y + S - 1, S * 0.8, 0.3);
    if (!b.built) {
      drawScaffold(ctx, p.x, p.y, S, 1 - b.work / 40);
    } else {
      switch (b.kind) {
        case 'o2':
          drawO2Machine(ctx, p.x, p.y, S, on, now);
          break;
        case 'gen': {
          const sp = (this.spin.get(b.id) ?? 0) + (on ? 0.06 : 0);
          this.spin.set(b.id, sp);
          drawTreadwheel(ctx, p.x, p.y, S, sp, on, now);
          break;
        }
        case 'farm':
          drawPlanter(ctx, p.x, p.y, S, b.grow, b.tend, b.status === 'hot', now);
          break;
        case 'cool':
          drawCooler(ctx, p.x, p.y, S, on, now);
          break;
        case 'puri':
          drawPurifier(ctx, p.x, p.y, S, on, clamp01((s.temp[idx(b.x, b.y)] - 24) / 16), now);
          break;
        case 'scrub':
          drawScrubber(ctx, p.x, p.y, S, on, now);
          break;
        case 'vent':
          drawVent(ctx, p.x, p.y, S, on, now);
          break;
        case 'spring':
          drawSpring(ctx, p.x, p.y, S, s.net.level, now);
          break;
      }
      const fl = this.flash.level('b' + b.id, now, 260);
      if (fl > 0) {
        ctx.fillStyle = `rgba(255,255,220,${0.6 * fl})`;
        ctx.fillRect(p.x, p.y - S * 0.3, S, S * 1.3);
      }
    }
    // 優先度の数字
    if (b.kind !== 'spring') {
      ctx.fillStyle = b.prio === 0 ? '#ff5252' : b.prio >= 7 ? '#ffd54f' : 'rgba(255,255,255,0.7)';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText(String(b.prio), p.x + 2, p.y + S - 3);
    }
    // 詰まりの札（点滅）
    const bd = BADGE[b.status];
    if (bd && b.built) {
      ctx.globalAlpha = 0.65 + 0.35 * Math.sin(now / 180);
      drawStatusBadge(ctx, p.x + S * 0.82, p.y - S * 0.22, 8, bd[0], bd[1]);
      ctx.globalAlpha = 1;
    }
  }

  private drawCoolerTags(s: GameState): void {
    const ctx = this.ctx;
    const cools = s.buildings.filter((b) => b.kind === 'cool' && b.built).sort((a, c) => a.y - c.y || a.x - c.x);
    const d10 = new Map<number, number>();
    for (const b of cools) {
      let h = this.coolHist.get(b.id);
      if (!h) this.coolHist.set(b.id, (h = []));
      if (!h.length || h[h.length - 1].tick !== s.tick) {
        if (h.length && h[h.length - 1].tick > s.tick) h.length = 0; // 巻き戻し（やり直し）
        h.push({ tick: s.tick, made: b.made });
        while (h.length > 1 && s.tick - h[0].tick > 100) h.shift();
      }
      d10.set(b.id, b.made - h[0].made);
    }
    // 隣り合う冷却器（同じ段で 3 マス以内）は札を 1 枚にまとめる（重なって読めなくなるのを防ぐ）
    const groups: Building[][] = [];
    for (const b of cools) {
      const g = groups[groups.length - 1];
      const last = g?.[g.length - 1];
      if (last && last.y === b.y && b.x - last.x <= 3) g.push(b);
      else groups.push([b]);
    }
    for (const g of groups) {
      const sum = g.reduce((a, b) => a + (d10.get(b.id) ?? 0), 0);
      const tot = g.reduce((a, b) => a + b.made, 0);
      const cnt = g.length > 1 ? `×${g.length} ` : '';
      const lines: [string, string][] = [];
      lines.push(sum > 0.05 ? [`${cnt}−${sum.toFixed(1)}℃/10秒`, '#80deea'] : [`${cnt}−0℃/10秒`, '#90a4ae']);
      const stop = g.filter((b) => b.status !== 'ok' && b.status !== 'idle');
      if (stop.length) {
        const st = stop[0].status;
        const sec = Math.ceil(Math.max(...stop.map((b) => b.stopRun ?? 0)) / 10);
        lines.push([`${g.length > 1 ? `${stop.length} 台 ` : ''}${STATUS_NAME[st]} ${sec}秒`, '#ff8a80']);
      } else if (g.every((b) => b.status === 'idle')) lines.push([`冷えている ${TUNE.coolTarget}℃以下`, '#a5d6a7']);
      else lines.push([`計 −${Math.round(tot)}℃`, '#b2ebf2']);
      const p0 = this.cellPx(g[0].x, g[0].y);
      const p1 = this.cellPx(g[g.length - 1].x, g[0].y);
      drawBuildingTag(ctx, (p0.x + p1.x + S) / 2, p0.y - S * 0.45, lines);
    }
    for (const id of [...this.coolHist.keys()]) if (!cools.some((b) => b.id === id)) this.coolHist.delete(id);
  }

  private drawResident(s: GameState, r: Resident, now: number): void {
    const ctx = this.ctx;
    const ip = this.interp.get(r.id, r.x, r.y, now);
    const cx = BX + (ip.x + 0.5) * S;
    const foot = BY + (ip.y + 1) * S;
    // 梯子の途中では横にならない（段に着いてから眠る）
    const sleeping = r.state === 'sleep' && !r.climbing && Math.abs(ip.y - Math.round(ip.y)) < 0.05;
    drawShadow(ctx, cx, foot - 1, S * 0.5, 0.3);
    const body = TRAIT_COLOR[r.trait] ?? '#90a4ae';
    const T = s.temp[idx(Math.round(r.x), Math.round(r.y))];
    if (sleeping) {
      ctx.save();
      ctx.translate(cx, foot - 5);
      ctx.rotate(-Math.PI / 2);
      drawPlayer(ctx, 0, 0, S * 0.8, { body, tool: 'none', face: 1 });
      ctx.restore();
      ctx.fillStyle = '#c5cae9';
      ctx.font = 'bold 11px sans-serif';
      const z = (now / 700 + r.id * 0.3) % 1;
      ctx.globalAlpha = 1 - z;
      ctx.fillText('z', cx + 6 + z * 6, foot - 14 - z * 12);
      ctx.globalAlpha = 1;
    } else {
      const working = r.state === 'work';
      const job = r.job?.kind;
      const walk = ip.moving || r.climbing ? ip.walk : working && job === 'gen' ? (now / 400) % 1 : 0;
      const swing = working && (job === 'build' || job === 'tend' || job === 'deepen') ? (now / 450 + r.id * 0.2) % 1 : 0;
      const gasp = r.breath < 40;
      drawPlayer(ctx, cx, foot - S * 0.42, S * 0.8, {
        body,
        tool: job === 'build' || job === 'deepen' ? 'pick' : 'none',
        face: r.climbing ? 1 : ip.face,
        walk,
        swing,
        flash: gasp ? 0.4 + 0.4 * Math.sin(now / 90) : 0,
        idle: now + r.id * 300,
      });
      if (T > 34) {
        ctx.fillStyle = '#80d8ff';
        const k = (now / 500 + r.id) % 1;
        ctx.fillRect(cx + 5, foot - S * 0.75 + k * 10, 2, 3);
      }
    }
    // 息と体調の小さな棒
    if (r.breath < 99 || r.hp < 99) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(cx - 10, foot - S - 6, 20, 6);
      ctx.fillStyle = '#4fc3f7';
      ctx.fillRect(cx - 10, foot - S - 6, (20 * r.breath) / 100, 3);
      ctx.fillStyle = r.hp < 40 ? '#ff5252' : '#81c784';
      ctx.fillRect(cx - 10, foot - S - 3, (20 * r.hp) / 100, 3);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(r.name, cx, foot + 9);
    ctx.textAlign = 'start';
  }

  // ───────────── 上の帯・右の欄・凡例 ─────────────

  private drawTop(s: GameState): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#161a22';
    ctx.fillRect(0, 0, CW, 44);
    const dt = s.tick % DAY;
    const alive = s.residents.filter((r) => r.alive).length;
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`${Math.min(DAYS, s.day)} 日目 / ${DAYS}`, 12, 28);
    // 日の時計
    const bx = 130;
    const bw = 260;
    ctx.fillStyle = '#2a3040';
    ctx.fillRect(bx, 16, bw, 14);
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(bx, 16, (bw * Math.min(dt, NIGHT_AT)) / DAY, 14);
    ctx.fillStyle = '#5c6bc0';
    ctx.fillRect(bx + (bw * NIGHT_AT) / DAY, 16, (bw * Math.max(0, dt - NIGHT_AT)) / DAY, 14);
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(bx + (bw * NIGHT_AT) / DAY, 14, 1, 18);
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#ddd';
    ctx.fillText(s.night ? '夜（眠る）' : `夜まで ${Math.ceil((NIGHT_AT - dt) / 10)} 秒`, bx + bw + 8, 28);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e0f2f1';
    ctx.fillText(`住民 ${alive} 人`, 520, 28);
    ctx.fillStyle = '#ffe0b2';
    ctx.fillText(`資材 ${s.mats}`, 620, 28);
    ctx.fillStyle = '#c8e6c9';
    ctx.fillText(`食料 ${s.food.toFixed(1)}`, 710, 28);
    ctx.fillStyle = '#fff59d';
    ctx.fillText(`点 ${Math.round(s.metrics.score)}`, 820, 28);
    ctx.fillStyle = '#90a4ae';
    ctx.font = '12px sans-serif';
    ctx.fillText(`表示: ${OVERLAY_NAME[this.ui.overlay]}（Tab）`, 920, 28);
  }

  private drawPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    const x = PX;
    let y = BY;
    const w = CW - PX - 8;
    ctx.fillStyle = '#141820';
    ctx.fillRect(x - 4, y - 4, w + 8, H * S + 8);
    const e = s.est;
    const line = (label: string, text: string, color = '#e0e0e0', bad = false) => {
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#9aa5b1';
      ctx.fillText(label, x + 2, y + 13);
      ctx.fillStyle = bad ? '#ff8a80' : color;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(text, x + 62, y + 13);
      y += 18;
    };
    const bar = (k: number, color: string, label: string) => {
      ctx.fillStyle = '#2a3040';
      ctx.fillRect(x + 62, y + 2, w - 70, 9);
      ctx.fillStyle = color;
      ctx.fillRect(x + 62, y + 2, (w - 70) * clamp01(k), 9);
      ctx.fillStyle = '#cfd8dc';
      ctx.font = '10px sans-serif';
      ctx.fillText(label, x + 2, y + 11);
      y += 14;
    };
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('流れ（1 秒あたり）', x + 2, y + 12);
    y += 20;
    const f2 = (v: number) => v.toFixed(2);
    line('酸素', `作る ${f2(e.o2Make)} ／ 吸う ${f2(e.o2Breath)}`, '#b3e5fc', e.o2Make < e.o2Breath);
    line('水', `湧く+戻る ${f2(e.waterIn)} ／ 使う ${f2(e.waterOut)}`, '#90caf9', e.waterOut > e.waterIn);
    bar(s.net.fresh / s.net.cap, '#42a5f5', `槽 ${Math.round(s.net.fresh)}/${Math.round(s.net.cap)}`);
    line('汚水', `出る ${f2(e.dirtyIn)} ／ 戻す ${f2(e.dirtyOut)}`, '#d7b98a', e.dirtyIn > e.dirtyOut && s.net.dirty > s.net.cap * 0.8);
    bar(s.net.dirty / s.net.cap, '#a1887f', `汚 ${Math.round(s.net.dirty)}・熱 ${Math.round(s.net.heat)}`);
    line('電気', `作る ${e.powerMake.toFixed(1)} ／ 使う ${e.powerUse.toFixed(1)}`, '#fff59d', e.powerUse > e.powerMake * 1.05 && s.power.bat < s.power.cap * 0.3);
    bar(s.power.bat / s.power.cap, '#fdd835', `電池 ${Math.round(s.power.bat)}`);
    line('食料', `1 日 +${e.foodMake.toFixed(1)} ／ −${e.foodNeed.toFixed(1)}`, '#c8e6c9', e.foodMake < e.foodNeed);
    {
      const j = e.jobs ?? {};
      const parts = ['build', 'gen', 'tend', 'deepen', 'idle', 'flee'].filter((k) => (j[k] ?? 0) > 0).map((k) => `${JOB_NAME[k]} ${j[k]}`);
      line('仕事', parts.join('・') || '—', '#ffe0b2');
    }
    line('狭さ', `1 人の息と食事 ×${e.crowd.toFixed(2)}（${TUNE.crowd0} 人を越えると +${Math.round(TUNE.crowdK * 100)}%/人）`, e.crowd > 1.2 ? '#ffab91' : '#e0e0e0');
    line('湧き水', `段 ${s.net.level}・G で掘り下げ ${e.deepenCost}${s.net.deepenWork > 0 ? '（掘っている）' : ''}`, '#80d8ff');
    y += 4;
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('段ごとの空気', x + 2, y + 12);
    y += 18;
    for (let t = 0; t < TIERS; t++) {
      const ti = e.tiers[t];
      if (!ti) continue;
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#9aa5b1';
      ctx.fillText(`${t + 1} 段目`, x + 2, y + 11);
      const cells = [
        [`O₂ ${ti.o2.toFixed(2)}`, ti.o2 < 0.5 ? '#ff8a80' : '#b3e5fc'],
        [`CO₂ ${ti.co2.toFixed(2)}`, ti.co2 > 0.6 ? '#dce775' : '#c5e1a5'],
        [`${ti.t.toFixed(1)}℃（最高 ${Math.round(ti.maxT)}）`, ti.maxT > 34 ? '#ff8a65' : ti.maxT > 29 ? '#ffcc80' : '#e0e0e0'],
      ];
      let cx = x + 52;
      for (const [txt, col] of cells) {
        ctx.fillStyle = col;
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(txt, cx, y + 11);
        cx += ctx.measureText(txt).width + 10;
      }
      y += 16;
    }
    y += 4;
    // 詰まり
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('詰まっている所', x + 2, y + 12);
    y += 18;
    // 同じ設備・同じ理由は 1 行にまとめる（「菜園 ×4（3・4 段目）: 暑すぎる 30〜33℃」）
    const groups = new Map<string, Building[]>();
    for (const b of s.buildings) {
      if (!b.built || !BADGE[b.status]) continue;
      const k = b.kind + '|' + b.status;
      const g = groups.get(k);
      if (g) g.push(b);
      else groups.set(k, [b]);
    }
    const rows = [...groups.values()].sort((a, c) => c.length - a.length).slice(0, 6);
    if (!rows.length) {
      ctx.fillStyle = '#81c784';
      ctx.font = '12px sans-serif';
      ctx.fillText('なし（全部動いている）', x + 6, y + 12);
      y += 16;
    }
    for (const g of rows) {
      const b = g[0];
      const bd = BADGE[b.status]!;
      drawStatusBadge(ctx, x + 10, y + 7, 7, bd[0], bd[1]);
      ctx.fillStyle = '#ffccbc';
      ctx.font = '12px sans-serif';
      let extra = '';
      if (b.status === 'hot') {
        const ts = g.map((q) => Math.round(s.temp[idx(q.x, q.y)]));
        const lo = Math.min(...ts);
        const hi = Math.max(...ts);
        extra = lo === hi ? ` ${lo}℃` : ` ${lo}〜${hi}℃`;
      } else if (b.status === 'noWorker') {
        // 人がどこへ行っているか（一番多い仕事）
        const j = e.jobs ?? {};
        const top = ['gen', 'tend', 'build', 'deepen', 'flee', 'idle'].sort((a, c) => (j[c] ?? 0) - (j[a] ?? 0))[0];
        if ((j[top] ?? 0) > 0) extra = `（${JOB_NAME[top]}へ ${j[top]} 人）`;
      }
      const tiers = [...new Set(g.map((q) => q.tier + 1))].sort((a, c) => a - c).join('・');
      const longest = Math.ceil(Math.max(...g.map((q) => q.stopRun ?? 0)) / 10);
      const cnt = g.length > 1 ? ` ×${g.length}` : '';
      ctx.fillText(`${KIND_NAME[b.kind]}${cnt}（${tiers} 段目）: ${STATUS_NAME[b.status]}${extra}・${longest}秒`, x + 22, y + 11);
      y += 16;
    }
    y += 6;
    // 入りたい人
    if (s.offer) {
      const o = s.offer;
      const left = Math.max(0, Math.ceil((o.until - s.tick) / 10));
      const pulse = 0.5 + 0.5 * Math.sin(now / 200);
      ctx.fillStyle = `rgba(255,224,130,${0.12 + 0.1 * pulse})`;
      ctx.fillRect(x, y, w, 74);
      ctx.strokeStyle = '#ffe082';
      ctx.strokeRect(x, y, w, 74);
      ctx.fillStyle = '#ffe082';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(`入りたい人: ${o.name}（${o.trait}）　あと ${left} 秒`, x + 6, y + 17);
      ctx.fillStyle = '#fff';
      ctx.font = '12px sans-serif';
      ctx.fillText(`入居の資材 ${e.admitCost}（今 ${s.mats}）・狭さ ×${e.crowd.toFixed(2)} → ×${e.crowdNext.toFixed(2)}`, x + 6, y + 34);
      ctx.fillText(`受け入れると 酸素 −${e.perO2.toFixed(3)}/秒・食料 −${(e.perFood * (o.trait === '大食い' ? 1.3 : 1)).toFixed(2)}/日・資材 +2/日`, x + 6, y + 50);
      ctx.fillStyle = s.mats >= e.admitCost ? '#fff' : '#ff8a80';
      ctx.fillText(s.mats >= e.admitCost ? 'Y 受け入れる ／ N 断る（黙っていると断る）' : `資材が足りない（あと ${e.admitCost - s.mats}）・N 断る`, x + 6, y + 66);
      y += 80;
    }
    // 道具
    const tools: [string, Kind | 'pipe' | 'remove', string][] = [
      ['1', 'o2', `酸素機 ${COST.o2}`],
      ['2', 'gen', `踏み車 ${COST.gen}`],
      ['3', 'farm', `菜園 ${COST.farm}`],
      ['4', 'cool', `冷却器 ${COST.cool}`],
      ['5', 'puri', `浄水器 ${COST.puri}`],
      ['6', 'scrub', `吸い取り機 ${COST.scrub}`],
      ['7', 'pipe', '管 1'],
      ['8', 'vent', `換気口 ${COST.vent}`],
      ['X', 'remove', '外す'],
    ];
    const by = BY + H * S - 92;
    ctx.fillStyle = '#9aa5b1';
    ctx.font = '11px sans-serif';
    ctx.fillText('置く物（数字キー → Space／クリック）', x + 2, by - 4);
    tools.forEach(([k, id, label], i) => {
      const tx = x + (i % 5) * (w / 5);
      const ty = by + Math.floor(i / 5) * 26;
      const sel = this.ui.tool === id;
      ctx.fillStyle = sel ? '#3949ab' : '#232a36';
      ctx.fillRect(tx + 1, ty, w / 5 - 3, 22);
      ctx.fillStyle = sel ? '#fff' : '#cfd8dc';
      ctx.font = `${sel ? 'bold ' : ''}11px sans-serif`;
      ctx.fillText(`${k} ${label}`, tx + 5, ty + 15);
    });
    // カーソルのマス
    const u = this.ui;
    if (u.cx >= 0 && u.cx < W && u.cy >= 0 && u.cy < H) {
      const i = idx(u.cx, u.cy);
      const b = s.buildings.find((q) => q.x === u.cx && q.y === u.cy);
      ctx.fillStyle = '#b0bec5';
      ctx.font = '11px sans-serif';
      const info = s.solid[i] ? `岩（管は通せる）${s.pipe[i] ? '・管' : ''}` : `O₂ ${s.o2[i].toFixed(2)} CO₂ ${s.co2[i].toFixed(2)} ${s.temp[i].toFixed(1)}℃${s.pipe[i] ? '・管' : ''}`;
      ctx.fillText(`(${u.cx},${u.cy}) ${info}${b ? `　${KIND_NAME[b.kind]} 優先 ${b.prio}（+/− で変える・0 で止める）` : ''}`, x + 2, by + 62);
    }
  }

  private drawLegendRow(): void {
    const ctx = this.ctx;
    const y = BY + H * S + 8;
    ctx.fillStyle = '#11141a';
    ctx.fillRect(0, y - 4, CW, CH - y + 4);
    const t = performance.now();
    drawLegend(
      ctx,
      BX,
      y,
      20,
      [
        { label: '住民（服の色＝特性）', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s * 0.45, s * 0.85, { body: '#4fc3f7', tool: 'none' }) },
        { label: '酸素機（水＋電気→O₂＋熱）', draw: (c, x, yy, s) => drawO2Machine(c, x, yy + 4, s * 0.8, true, t) },
        { label: '踏み車（人が回す→電気＋熱）', draw: (c, x, yy, s) => drawTreadwheel(c, x, yy + 2, s * 0.85, t / 400, true, t) },
        { label: '菜園（水＋世話→食料、暑いと止まる）', draw: (c, x, yy, s) => drawPlanter(c, x, yy, s, 0.8, 1, false, t) },
        { label: '冷却器（水→汚水、熱を汲む）', draw: (c, x, yy, s) => drawCooler(c, x, yy, s * 0.9, true, t) },
        { label: '浄水器（汚水→水、汲んだ熱が出る）', draw: (c, x, yy, s) => drawPurifier(c, x, yy + 2, s * 0.85, true, 0.6, t) },
        { label: '吸い取り機（CO₂→汚水）', draw: (c, x, yy, s) => drawScrubber(c, x, yy, s * 0.9, true, t) },
        { label: '換気口（CO₂→地上、外気が入る）', draw: (c, x, yy, s) => drawVent(c, x, yy + 6, s * 0.8, true, t) },
        { label: '仕事の線・人数', draw: (c, x, yy, s) => {
          drawAssignLine(c, x, yy + s * 0.8, x + s * 0.8, yy + s * 0.3, JOB_COLOR.tend, t, true);
          drawWorkerCount(c, x + s * 0.75, yy + s * 0.3, 2, JOB_COLOR.tend);
        } },
        { label: '湧き水', draw: (c, x, yy, s) => drawSpring(c, x, yy, s, 1, t) },
        { label: '管', draw: (c, x, yy, s) => drawPipeCell(c, x, yy, s, [false, true, false, true], true, false, (t / 900) % 1) },
        { label: '岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 1, 1) },
        { label: '床（土）', draw: (c, x, yy, s) => tileDirt(c, x, yy, s, 2, 4) },
        { label: '赤＝熱・緑＝CO₂・暗＝O₂薄', draw: (c, x, yy, s) => {
          c.fillStyle = 'rgba(255,90,40,0.7)';
          c.fillRect(x, yy, s / 3, s);
          c.fillStyle = 'rgba(120,145,55,0.8)';
          c.fillRect(x + s / 3, yy, s / 3, s);
          c.fillStyle = 'rgba(10,15,40,0.9)';
          c.fillRect(x + (2 * s) / 3, yy, s / 3, s);
        } },
      ],
      CW - 16,
    );
  }

  private drawBanner(s: GameState, now: number): void {
    const ctx = this.ctx;
    const g = this.banners.get(now, 2200, 8000, s.tick * 100);
    if (!g) return;
    const k = g.k;
    const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
    const a = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
    const cy = BY + 3 * S;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(BX, cy - 24 * pop, W * S, 48 * pop);
    ctx.fillStyle = g.b.color;
    ctx.font = `bold ${Math.round(22 * pop)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(g.b.text + (g.b.n > 1 ? ` ×${g.b.n}` : ''), BX + (W * S) / 2, cy + 8);
    ctx.restore();
    this.floats.avoid = { y0: cy - 24, y1: cy + 24 };
  }

  private drawEnd(s: GameState): void {
    const ctx = this.ctx;
    const m = s.metrics;
    const x0 = BX + W * S * 0.18;
    const y0 = BY + H * S * 0.2;
    const w = W * S * 0.64;
    const h = H * S * 0.6;
    ctx.fillStyle = 'rgba(8,10,16,0.88)';
    ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = s.won ? '#81c784' : '#ff8a80';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, w, h);
    ctx.fillStyle = s.won ? '#a5d6a7' : '#ff8a80';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(s.won ? `${DAYS} 日を越えた！` : m.alive === 0 ? '居住区は息絶えた…' : `${DAYS} 日目の終わり（はじめの人数を割った）`, x0 + w / 2, y0 + 42);
    ctx.font = '15px sans-serif';
    ctx.fillStyle = '#fff';
    const rows = [
      `点 ${Math.round(m.score)}　住民 ${m.alive} 人（最多 ${m.peakPop}・受け入れ ${m.accepted}・断った ${m.declined}）`,
      `倒れた ${m.deaths}（息 ${m.deathsBy.breath}・暑さ ${m.deathsBy.heat}・飢え ${m.deathsBy.hunger}）　食べ損ね ${m.missedMeals}`,
      `作った酸素 ${Math.round(m.o2Made)}・食料 ${m.foodMade}　管 ${m.pipes}　最高 ${Math.round(m.maxT)}℃`,
      `止まっていた時間（秒）: 水 ${Math.round((m.stallTicks.noWater ?? 0) / 10)}・電気 ${Math.round((m.stallTicks.noPower ?? 0) / 10)}・熱 ${Math.round((m.stallTicks.hot ?? 0) / 10)}・圧 ${Math.round((m.stallTicks.pressure ?? 0) / 10)}・人 ${Math.round((m.stallTicks.noWorker ?? 0) / 10)}`,
      'R でもう一度（次のシード）',
    ];
    rows.forEach((r, i) => ctx.fillText(r, x0 + w / 2, y0 + 86 + i * 30));
    ctx.textAlign = 'start';
    ctx.lineWidth = 1;
  }
}

export const DAYS_TOTAL = DAYS;
