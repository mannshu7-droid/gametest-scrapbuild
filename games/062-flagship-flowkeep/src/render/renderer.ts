import { TUNE, COST, type Game } from '../core/game';
import { H, ORE_JA, ORES, W, type Building, type GameState, type Kind, type Ore } from '../core/types';
import {
  BannerQueue,
  Flash,
  Floaters,
  Interp,
  Light,
  Particles,
  Shake,
  clamp01,
  easeOutBack,
  glowFrame,
  hereMarker,
  type LightSpot,
} from './juice';
import {
  drawBelt,
  drawBug,
  drawEnemy,
  drawTurret,
  drawCracks,
  drawDrill,
  drawDropship,
  drawLegend,
  drawOreChunk,
  drawPad,
  drawPlayer,
  drawShadow,
  drawSupplyCrate,
  shade,
  tileDirt,
  tileOre,
  tileRock,
} from './sprites';

export const T = 36;
const BW = W * T;
const BH = H * T;
const PANEL = 316;
const LEG = 56;
/** 盤の下の帯（波の予告・熱・弾の見積もり） */
const STRIP = 132;
export const ORE_GEM: Record<Ore, string> = { cu: '#e08a48', fe: '#a9c4dc' };
export type Tool = Kind | 'hand';
export const TOOLS: Tool[] = ['belt', 'drill', 'box', 'tur', 'hand'];
const TOOL_JA: Record<Tool, string> = { belt: 'ベルト 銅1', drill: 'ドリル 銅6', box: '倉庫 銅10', tur: '砲台 銅8', hand: '手（掘る・崩す）' };
const LANE_JA = ['上の口', '下の口'];
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const fmtT = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** コア: 2×2 の金属の箱、真ん中の炉が流れに合わせて脈打つ。満杯の鉱石があると赤く点滅 */
function drawCore(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, lv: number, pulse: number, full: number, now: number): void {
  const w = s * 2;
  ctx.save();
  drawShadow(ctx, x + w / 2, y + w * 0.98, w * 0.9, 0.4);
  ctx.fillStyle = '#4a5260';
  ctx.fillRect(x + 2, y + 2, w - 4, w - 4);
  ctx.fillStyle = '#6b7685';
  ctx.fillRect(x + 6, y + 6, w - 12, w - 12);
  // 角のボルトと段の帯
  ctx.fillStyle = '#2e333c';
  for (const [bx, by] of [
    [8, 8],
    [w - 12, 8],
    [8, w - 12],
    [w - 12, w - 12],
  ])
    ctx.fillRect(x + bx, y + by, 4, 4);
  for (let i = 0; i < lv; i++) {
    ctx.fillStyle = '#ffd34a';
    ctx.fillRect(x + 10 + i * 9, y + w - 9, 6, 4);
  }
  // 炉
  const r = s * 0.42 * (1 + pulse * 0.12);
  const g = ctx.createRadialGradient(x + w / 2, y + w / 2, 2, x + w / 2, y + w / 2, r);
  g.addColorStop(0, '#fff6c8');
  g.addColorStop(0.5, full > 0 ? `rgb(255,${120 - 60 * Math.abs(Math.sin(now / 160))},80)` : '#ffb347');
  g.addColorStop(1, 'rgba(120,60,20,0.2)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x + w / 2, y + w / 2, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2e333c';
  ctx.lineWidth = 3;
  ctx.stroke();
  // 入り口の矢印（4辺）
  ctx.fillStyle = 'rgba(255,220,120,0.55)';
  for (let d = 0; d < 4; d++) {
    ctx.save();
    ctx.translate(x + w / 2, y + w / 2);
    ctx.rotate((d * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(-5, -w / 2 + 3);
    ctx.lineTo(5, -w / 2 + 3);
    ctx.lineTo(0, -w / 2 + 9);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  cursor = { x: 10, y: 10 };
  cursorT = 0;
  tool: Tool = 'belt';
  dir = 1;
  /** パネルのボタン（クリック/タップ） */
  buttons: { x: number; y: number; w: number; h: number; act: string }[] = [];
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private interp = new Interp(200, 2.5);
  private prev: { tick: number; strikes: number; capFull: Record<Ore, boolean>; lastWarn: number } | null = null;
  private tileCache: HTMLCanvasElement | null = null;
  private tileSig = '';
  private corePulse = 0;
  private launchAnim: { t0: number; ok: boolean } | null = null;
  private lastNow = 0;
  /** 盤の上で掘っている岩（崩しの進み） */
  private digK = new Map<number, number>();
  /** 持ち運びの絵（コア→ロケット） */
  private flies: { x0: number; y0: number; x1: number; y1: number; t0: number; ore: Ore }[] = [];
  /** 戦績（打ち上げごと） */
  private log: { idx: number; ok: boolean; pts: number; flow: number }[] = [];
  /** 062: 敵の補間・弾の軌跡・被弾の赤い縁・波の記録 */
  private einterp = new Interp(480, 2.5);
  private tracers: { x0: number; y0: number; x1: number; y1: number; t0: number; ore: Ore }[] = [];
  private hurtEdge = 0;
  private waveLog: { idx: number; str: number; leak: number }[] = [];
  private waveStart = { idx: -1, dmg: 0, str: 0 };
  /** 敵の id → 最後に撃った砲のマス（撃破数の札を弾ませる） */
  private shooter = new Map<number, string>();
  private pathCache: { sig: string; cells: number[] } = { sig: '', cells: [] };

  constructor(public canvas: HTMLCanvasElement) {
    canvas.width = BW + PANEL;
    canvas.height = BH + LEG + STRIP;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.prev = null;
    this.tileSig = '';
    this.log = [];
    this.flies = [];
    this.launchAnim = null;
    this.tracers = [];
    this.waveLog = [];
    this.waveStart = { idx: -1, dmg: 0, str: 0 };
  }

  toTile(px: number, py: number): { x: number; y: number } | null {
    if (px < 0 || py < 0 || px >= BW || py >= BH) return null;
    return { x: Math.floor(px / T), y: Math.floor(py / T) };
  }

  /** 1 tick 後の出来事を拾う（粒子・数字・帯） */
  consume(s: GameState): void {
    const now = this.lastNow || performance.now();
    const at = s.tick * 100;
    const cx = (s.core.x + 1) * T;
    const cy = (s.core.y + 1) * T;
    for (const e of s.events) {
      switch (e.k) {
        case 'mine':
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 5, colors: [ORE_GEM[e.ore], '#6b5a48', '#fff1c0'], speed: [40, 120], life: [0.25, 0.5], size: [2, 4], gravity: 260, shape: 'square' });
          this.floats.addSum(e.x * T + T / 2, e.y * T, 'hand' + e.ore, 1, ORE_GEM[e.ore], 12, 0.6, 50, (v) => `+${v} ${ORE_JA[e.ore]}`);
          break;
        case 'drill':
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 3, colors: [ORE_GEM[e.ore], '#8a7a66'], speed: [30, 90], life: [0.2, 0.4], size: [2, 3], gravity: 200, shape: 'square' });
          this.flash.hit('d' + e.x + ',' + e.y, now, 90);
          break;
        case 'store':
          this.corePulse = 1;
          if (Math.random() < 0.35) this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 2, colors: [ORE_GEM[e.ore], '#fff6c8'], shape: 'spark', speed: [30, 80], life: [0.2, 0.35], size: [2, 3] });
          this.floats.addSum(cx, cy - T * 1.1, 'in' + e.ore, 1, ORE_GEM[e.ore], 13, 0.7, 60, (v) => `+${v} ${ORE_JA[e.ore]}`);
          break;
        case 'deposit':
          this.floats.add(cx, cy - T * 0.6, `手で +${e.n} ${ORE_JA[e.ore]}`, ORE_GEM[e.ore], 14, 1);
          this.parts.emit(cx, cy, { count: 10, colors: [ORE_GEM[e.ore], '#fff'], shape: 'spark', speed: [60, 160], life: [0.3, 0.6] });
          break;
        case 'dig': {
          const k = e.y * W + e.x;
          if (e.done) {
            this.digK.delete(k);
            this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 22, colors: ['#8a8a8a', '#5e5e5e', '#b0a090'], speed: [60, 220], life: [0.4, 0.9], size: [3, 6], gravity: 300, shape: 'square' });
            this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 6, colors: ['rgba(200,190,170,0.6)'], shape: 'smoke', speed: [10, 40], life: [0.6, 1.1], size: [10, 18] });
            this.floats.add(e.x * T + T / 2, e.y * T, '岩を崩した', '#e8e0d0', 13, 0.9);
            this.shake.add(0.22);
          } else {
            this.digK.set(k, (this.digK.get(k) ?? 0) + 1 / TUNE.digT);
            if (s.tick % 3 === 0) this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 2, colors: ['#9a9a9a', '#6e6e6e'], speed: [40, 100], life: [0.2, 0.4], size: [2, 3], gravity: 240, shape: 'square' });
          }
          break;
        }
        case 'build':
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: e.kind === 'belt' ? 4 : 12, colors: ['#f2c14e', '#ffffff', '#9aa3ad'], shape: 'spark', speed: [40, 140], life: [0.2, 0.45] });
          this.flash.hit('b' + e.x + ',' + e.y, now, 160);
          if (e.kind !== 'belt') this.floats.add(e.x * T + T / 2, e.y * T, e.kind === 'drill' ? '−銅6 ドリル' : e.kind === 'tur' ? `−銅${TUNE.turCost} 砲台` : `−銅${TUNE.boxCost} 倉庫`, '#ffd34a', 12, 0.8);
          break;
        case 'remove':
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 8, colors: ['#9aa3ad', '#f2c14e'], speed: [40, 120], life: [0.2, 0.5], gravity: 200, shape: 'square' });
          if (e.kind !== 'belt') this.floats.add(e.x * T + T / 2, e.y * T, `+銅${COST(e.kind)} 返った`, '#ffd34a', 12, 0.8);
          break;
        case 'deplete':
          this.banners.push(`${ORE_JA[e.ore]}の鉱脈が尽きた — 次の鉱脈へ`, '#ff9a6a', 'dep', now, at);
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 14, colors: ['#6b5a48', '#3d342a'], shape: 'smoke', speed: [10, 50], life: [0.6, 1.2], size: [8, 16] });
          this.shake.add(0.15);
          break;
        case 'jam':
          this.floats.addMerge(e.x * T + T / 2, e.y * T, '詰まり', '#ff7a5a', 11, 0.8, 90);
          break;
        case 'load': {
          const n = Math.min(6, Math.ceil(e.n / 2));
          for (let i = 0; i < n; i++) this.flies.push({ x0: cx, y0: cy, x1: (s.pad.x + 1) * T, y1: (s.pad.y + 1) * T, t0: now + i * 60, ore: e.ore });
          this.floats.add((s.pad.x + 1) * T, (s.pad.y + 0.3) * T, `積んだ ${ORE_JA[e.ore]} +${e.n}`, ORE_GEM[e.ore], 13, 0.9);
          break;
        }
        case 'upgrade':
          this.banners.push(`コア強化 Lv${e.lv} — 容量 +${TUNE.capUp}`, '#ffd34a', 'up', now, at);
          this.parts.emit(cx, cy, { count: 40, colors: ['#ffd34a', '#fff6c8', '#a9c4dc'], shape: 'ring', speed: [60, 200], life: [0.5, 1] });
          this.shake.add(0.3);
          break;
        case 'launch': {
          this.launchAnim = { t0: now, ok: e.ok };
          const px = (s.pad.x + 1) * T;
          const py = (s.pad.y + 1) * T;
          this.log.push({ idx: e.idx, ok: e.ok, pts: e.pts, flow: Math.round((s.flow.cu + s.flow.fe) * 60) });
          if (e.ok) {
            this.banners.push(`打ち上げ ${e.idx + 1} 成功 +${e.pts.toFixed(1)}点${e.extra ? `（余分 ${e.extra}）` : ''}`, '#7dffa0', 'launch' + e.idx, now, at);
            this.parts.emit(px, py + T * 0.6, { count: 60, colors: ['#ffb347', '#fff1a0', '#ff6a3a'], shape: 'circle', angle: Math.PI / 2, spread: 0.9, speed: [80, 260], life: [0.4, 1.0], size: [3, 7], gravity: -40 });
            this.parts.emit(px, py + T * 0.6, { count: 20, colors: ['rgba(220,220,220,0.6)'], shape: 'smoke', speed: [20, 90], life: [0.8, 1.6], size: [14, 26] });
            this.shake.add(0.6);
          } else {
            this.banners.push(`打ち上げ ${e.idx + 1} 積み不足 — 失敗 ${s.strikes}/${TUNE.maxStrikes}`, '#ff5a4a', 'launch' + e.idx, now, at);
            this.parts.emit(px, py, { count: 30, colors: ['#555', '#888', '#ff5a4a'], shape: 'smoke', speed: [20, 80], life: [0.8, 1.4], size: [10, 20] });
            this.shake.add(0.45);
          }
          break;
        }
        case 'delay':
          this.banners.push(TUNE.delayLock === 3 ? `打ち上げ ${e.idx + 1} を ${TUNE.delayT / 10} 秒延期 — 波も遅れて強さ +${TUNE.delayWave}` : `打ち上げ ${e.idx + 1} を ${TUNE.delayT / 10} 秒延期 — 波は先に来て強さ +${TUNE.delayWave}`, '#ffb04a', 'delay', now, at);
          this.floats.add((s.pad.x + 1) * T, (s.pad.y - 0.2) * T, `延期 +${TUNE.delayT / 10}秒`, '#ffb04a', 15, 1.2);
          this.shake.add(0.2);
          break;
        case 'built':
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 12, colors: ['#ffd34a', '#fff'], shape: 'spark', speed: [40, 120], life: [0.3, 0.6] });
          break;
        case 'end':
          this.banners.push(e.win ? `全部の打ち上げを終えた！ ${s.metrics.score.toFixed(1)}点` : s.metrics.end === 'core' ? 'コアが壊された — 終わり' : `打ち上げ失敗が ${TUNE.maxStrikes} 回 — 終わり`, e.win ? '#7dffa0' : '#ff5a4a', 'end', now, at);
          break;
        case 'wave':
          this.banners.push(`波 ${e.idx + 1} が${LANE_JA[e.lane]}から来た ×${e.n}`, '#ff7a5a', 'wave' + e.idx, now, at);
          this.waveStart = { idx: e.idx, dmg: s.metrics.coreDmg, str: s.metrics.waveStr[e.idx] ?? 0 };
          this.shake.add(0.35);
          break;
        case 'spawn':
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 8, colors: ['#5a3a2a', '#8a5a3a', 'rgba(60,40,30,0.6)'], shape: 'smoke', speed: [20, 70], life: [0.4, 0.8], size: [8, 14] });
          break;
        case 'shot': {
          const x0 = e.x * T + T / 2;
          const y0 = e.y * T + T / 2;
          this.tracers.push({ x0, y0, x1: e.tx * T + T / 2, y1: e.ty * T + T / 2, t0: now, ore: e.ore });
          this.shooter.set(e.id, e.x + ',' + e.y);
          this.parts.emit(x0, y0, { count: 3, colors: ['#fff1a0', ORE_GEM[e.ore]], shape: 'spark', speed: [40, 110], life: [0.08, 0.18], size: [2, 3] });
          break;
        }
        case 'hurt':
          this.flash.hit('e' + e.id, now, 140);
          this.floats.addSum(e.x * T + T / 2, e.y * T, 'h' + e.id, e.dmg, '#ffe08a', 12, 0.5, 40, (v) => `−${v.toFixed(v % 1 ? 1 : 0)}`);
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 3, colors: ['#ffe08a', '#c8603a'], shape: 'spark', speed: [40, 120], life: [0.1, 0.25], size: [2, 3] });
          break;
        case 'kill':
          if (this.shooter.has(e.id)) this.flash.hit('k' + this.shooter.get(e.id), now, 400);
          this.shooter.delete(e.id);
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: e.kind === 'brute' ? 30 : 14, colors: ['#7a4a2a', '#c8603a', '#3a2a1a', '#ffd34a'], speed: [60, 200], life: [0.3, 0.8], size: [2, 5], gravity: 220, shape: 'square' });
          this.floats.addMerge(e.x * T + T / 2, e.y * T - 4, e.kind === 'brute' ? '大きいのを撃破' : '撃破', '#ffd34a', e.kind === 'brute' ? 15 : 12, 0.8, 50);
          if (e.kind === 'brute') this.shake.add(0.25);
          break;
        case 'corehit':
          this.hurtEdge = 1;
          this.shake.add(0.12 + e.dmg * 0.03);
          this.floats.addSum(cx, cy - T * 1.3, 'core', e.dmg, '#ff5a4a', 15, 0.8, 80, (v) => `コア −${v}`);
          this.parts.emit(cx, cy, { count: 6, colors: ['#ff5a4a', '#ffb347', '#555'], shape: 'square', speed: [60, 160], life: [0.2, 0.5], gravity: 200 });
          break;
        case 'smash':
          this.flash.hit('b' + e.x + ',' + e.y, now, 120);
          this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: e.dead ? 16 : 4, colors: ['#9aa3ad', '#5a6370', '#f2c14e'], speed: [40, 160], life: [0.2, 0.6], size: [2, 5], gravity: 260, shape: 'square' });
          if (e.dead) {
            this.floats.addMerge(e.x * T + T / 2, e.y * T, e.kind === 'belt' ? 'ベルトを踏み壊された' : e.kind === 'tur' ? '砲台が壊された' : e.kind === 'drill' ? 'ドリルが壊された' : '倉庫が壊された', '#ff8a6a', 12, 1, 70);
            this.shake.add(0.15);
          }
          break;
        case 'feed':
          if (Math.random() < 0.3) this.parts.emit(e.x * T + T / 2, e.y * T + T / 2, { count: 2, colors: [ORE_GEM[e.ore], '#fff'], shape: 'spark', speed: [20, 60], life: [0.15, 0.3], size: [2, 3] });
          break;
        case 'heat':
          this.floats.addSum((s.pad.x + 1) * T, (s.pad.y + 1.6) * T, 'heat', e.n, '#ff7a3a', 13, 1, 80, (v) => `熱 +${v.toFixed(1)}（次の波が強く）`);
          break;
        case 'lock': {
          // v0.3.0: 弾倉が閉じた瞬間、コアの上に「弾倉 n」が飛ぶ
          this.floats.add(cx, cy - T * 1.6, `弾倉 ${e.n}${e.delay ? '（延期の在庫）' : ''} で閉じた`, '#9ad8ff', 16, 1.6);
          this.parts.emit(cx, cy, { count: 24, colors: ['#9ad8ff', '#ffffff', '#ffd34a'], shape: 'ring', speed: [40, 140], life: [0.4, 0.9] });
          break;
        }
        case 'cleared': {
          const leak = s.metrics.coreDmg - this.waveStart.dmg;
          this.waveLog.push({ idx: e.idx, str: this.waveStart.str, leak });
          // v0.3.0: 凌いだ帯に内訳（砲台 n 体・コアの砲 m 体・コアの傷）
          this.banners.push(`波 ${e.idx + 1} を${leak <= 0 ? '無傷で' : ''}凌いだ — 砲台 ${e.tur} 体・コアの砲 ${e.core} 体${leak > 0 ? `・コア −${leak}` : ''}`, leak <= 0 ? '#7dffa0' : '#ffd34a', 'clr' + e.idx, now, at);
          // 最後の波を凌いだら、畳むと銅が戻ることを知らせる
          const nt = s.buildings.filter((b) => b.kind === 'tur').length;
          if (!s.wave && nt) this.banners.push(`もう波は来ない — 砲台を畳むと銅 +${nt * TUNE.turCost}（最後の便へ）`, '#9ad8ff', 'foldtip', now, at);
          break;
        }
        default:
          break;
      }
    }
    // 満杯になった瞬間・打ち上げ 30 秒前
    const capFull = { cu: TUNE.capOn === 1 && s.core.stock.cu >= s.core.cap, fe: TUNE.capOn === 1 && s.core.stock.fe >= s.core.cap };
    if (this.prev) {
      for (const o of ['cu', 'fe'] as Ore[])
        if (capFull[o] && !this.prev.capFull[o]) {
          this.banners.push(`コアの${ORE_JA[o]}が満杯 — 使うか積むか`, '#ffb04a', 'full' + o, now, at);
          this.shake.add(0.12);
        }
      const r = s.rocket;
      if (r) {
        const left = r.order.at - s.tick;
        if (left === 300) this.banners.push(`打ち上げ ${r.order.idx + 1} まで 30 秒`, '#9ad8ff', 'warn', now, at);
      }
      const wv = s.wave;
      if (wv && wv.at - s.tick === 150) this.banners.push(`波 ${wv.idx + 1} まで 15 秒 — ${LANE_JA[wv.lane]}・小${wv.bugs} 大${wv.brutes}`, '#ff9a6a', 'wwarn' + wv.idx, now, at);
    }
    this.prev = { tick: s.tick, strikes: s.strikes, capFull, lastWarn: 0 };
  }

  private buildTileCache(s: GameState): void {
    const sig = s.tiles.map((t) => (t.t === 'rock' ? 'r' : t.t === 'ore' ? (t.amt > 0 ? 'o' : 'x') : '.')).join('');
    if (sig === this.tileSig && this.tileCache) return;
    this.tileSig = sig;
    if (!this.tileCache) this.tileCache = Object.assign(document.createElement('canvas'), { width: BW, height: BH });
    const c = this.tileCache.getContext('2d') as CanvasRenderingContext2D;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const t = s.tiles[y * W + x];
        const px = x * T;
        const py = y * T;
        if (t.t === 'rock') tileRock(c, px, py, T, x, y, '#6c6a66');
        else if (t.t === 'ore' && t.amt > 0) {
          tileOre(c, px, py, T, x, y, ORE_GEM[t.ore!]);
          // 岩と見分けるため、鉱石の色を薄く重ねる
          c.fillStyle = t.ore === 'cu' ? 'rgba(224,138,72,0.22)' : 'rgba(150,190,230,0.22)';
          c.fillRect(px, py, T, T);
        }
        else {
          tileDirt(c, px, py, T, x, y);
          if (t.t === 'ore') {
            // 掘り尽くした跡
            c.fillStyle = 'rgba(30,22,16,0.35)';
            c.beginPath();
            c.ellipse(px + T / 2, py + T / 2, T * 0.34, T * 0.24, 0, 0, Math.PI * 2);
            c.fill();
          }
        }
      }
  }

  draw(s: GameState, game: Game, now: number, dt: number): void {
    this.lastNow = now;
    const ctx = this.ctx;
    this.buttons = [];
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    this.corePulse = Math.max(0, this.corePulse - dt * 4);
    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const sh = this.shake.offset(now, 7);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, BW, BH);
    ctx.clip();
    ctx.translate(sh.x, sh.y);
    this.buildTileCache(s);
    ctx.drawImage(this.tileCache!, 0, 0);
    // 鉱石の残り（小さな棒）と崩しのひび
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const t = s.tiles[y * W + x];
        if (t.t === 'ore' && t.amt > 0 && t.amt < t.amt0) {
          const k = t.amt / t.amt0;
          ctx.fillStyle = 'rgba(0,0,0,0.5)';
          ctx.fillRect(x * T + 4, y * T + T - 6, T - 8, 3);
          ctx.fillStyle = k < 0.25 ? '#ff6a4a' : ORE_GEM[t.ore!];
          ctx.fillRect(x * T + 4, y * T + T - 6, (T - 8) * k, 3);
        }
        if (t.t === 'rock') {
          const k = this.digK.get(y * W + x);
          if (k) drawCracks(ctx, x * T, y * T, T, Math.min(1, k), x, y);
        }
      }
    // 崩す列（点線の枠）
    for (const d of s.player.digQ) glowFrame(ctx, d.x * T + 2, d.y * T + 2, T - 4, T - 4, '#ffd34a', 0.5 + 0.5 * Math.sin(now / 200), true);
    // 発射台とロケット
    const px = (s.pad.x + 1) * T;
    const py = (s.pad.y + 1) * T;
    const r = s.rocket;
    const left = r ? (r.order.at - s.tick) / 10 : 0;
    drawPad(ctx, px, py + T * 0.2, T * 0.75, !!r && left < 30, now);
    let lift = 0;
    if (this.launchAnim) {
      const k = (now - this.launchAnim.t0) / 1600;
      if (k > 1.4) this.launchAnim = null;
      else lift = this.launchAnim.ok ? clamp01(k) : 0;
    }
    if (this.launchAnim && this.launchAnim.ok && lift < 1) {
      ctx.save();
      ctx.translate(0, -lift * lift * T * 6);
      drawDropship(ctx, px, py, T * 0.8, lift, now);
      ctx.restore();
    } else if (r && (!this.launchAnim || (now - this.launchAnim.t0) > 1000)) {
      const k = this.launchAnim ? clamp01((now - this.launchAnim.t0 - 1000) / 400) : 1;
      ctx.save();
      ctx.translate(0, -(1 - easeOutBack(k)) * T * 3);
      drawDropship(ctx, px, py, T * 0.8, 0, now);
      ctx.restore();
    }
    // 積んだ量の帯（ロケットの横）
    if (r) {
      let yy = py - T * 0.9;
      for (const o of ['cu', 'fe'] as Ore[]) {
        if (r.order.need[o] <= 0) continue;
        const k = clamp01(r.loaded[o] / r.order.need[o]);
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(px + T * 1.1, yy, T * 1.6, 9);
        ctx.fillStyle = k >= 1 ? '#7dffa0' : ORE_GEM[o];
        ctx.fillRect(px + T * 1.1, yy, T * 1.6 * k, 9);
        // 送る判断をする所で見えるように、最後の便までの余分（足りなければ赤）を帯の右に
        const sp = s.budget[o].have - s.budget[o].need;
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const lab = sp >= 0 ? `${ORE_JA[o]} 余分${sp}まで` : `${ORE_JA[o]} ${-sp}足りない`;
        const lw = ctx.measureText(lab).width + 6;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(px + T * 2.75, yy - 1, lw, 11);
        ctx.fillStyle = sp < 0 ? `rgb(255,${110 + 40 * Math.sin(now / 160)},90)` : sp < 60 ? '#ffd34a' : '#a8e6b8';
        ctx.fillText(lab, px + T * 2.75 + 3, yy + 4.5);
        ctx.textBaseline = 'alphabetic';
        yy += 12;
      }
      if (s.delayed === r.order.idx) {
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffb04a';
        ctx.fillText(`延期中（波 +${TUNE.delayWave}）`, px, py + T * 1.35);
      }
    }
    // コア
    const capK = { cu: s.core.stock.cu / s.core.cap, fe: s.core.stock.fe / s.core.cap };
    const isFull = TUNE.capOn === 1 && (capK.cu >= 1 || capK.fe >= 1);
    drawCore(ctx, s.core.x * T, s.core.y * T, T, s.core.lv, this.corePulse, isFull ? 1 : 0, now);
    // 建物
    for (const b of s.buildings) this.drawBuilding(ctx, s, b, now, game);
    // ベルトの上の鉱石（流れる向きに補間）
    const frac = clamp01((now - this.tickAt) / 100);
    for (const b of s.buildings) {
      if (b.kind !== 'belt' || !b.item) continue;
      const k = Math.min(1, (b.prog + (b.st === 'full' ? 0 : frac)) / TUNE.beltT);
      const ox = DX[b.dir] * (k - 0.5) * T;
      const oy = DY[b.dir] * (k - 0.5) * T;
      drawOreChunk(ctx, b.x * T + T / 2 + ox, b.y * T + T / 2 + oy, T * 0.16, ORE_GEM[b.item]);
    }
    // v0.2.0: 踏み壊されたベルトの跡（点線の枠と元の向き。F かタップでまとめて直す）
    for (const g of s.ghosts) {
      const gx = g.x * T;
      const gy = g.y * T;
      const pulse = 0.55 + 0.35 * Math.sin(now / 200 + g.x);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = `rgba(255,190,80,${pulse})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(gx + 3, gy + 3, T - 6, T - 6);
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(255,190,80,${pulse * 0.8})`;
      const cxg = gx + T / 2;
      const cyg = gy + T / 2;
      ctx.beginPath();
      ctx.moveTo(cxg + DX[g.dir] * T * 0.28, cyg + DY[g.dir] * T * 0.28);
      ctx.lineTo(cxg - DY[g.dir] * T * 0.16 - DX[g.dir] * T * 0.1, cyg + DX[g.dir] * T * 0.16 - DY[g.dir] * T * 0.1);
      ctx.lineTo(cxg + DY[g.dir] * T * 0.16 - DX[g.dir] * T * 0.1, cyg - DX[g.dir] * T * 0.16 - DY[g.dir] * T * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // 062: 波の予告（口の矢印と、来る道の点線）・敵・弾の軌跡・コアの耐久
    this.drawWaveOnBoard(ctx, s, game, now);
    const eKeys: number[] = [];
    for (const e of s.enemies) {
      eKeys.push(e.id);
      const ie = this.einterp.get(e.id, e.x, e.y, now);
      const ex = ie.x * T + T / 2;
      const ey = ie.y * T + T / 2;
      const fl = this.flash.level('e' + e.id, now, 140);
      const hitting = e.hit !== -1;
      const lunge = hitting ? Math.max(0, Math.sin(((now % 1000) / 1000) * Math.PI * 2)) : 0;
      // v0.2.0: 足元の赤い輪（ベルトの上を歩く敵も見分けられるように）
      ctx.strokeStyle = `rgba(255,70,50,${0.55 + 0.25 * Math.sin(now / 180 + e.id)})`;
      ctx.lineWidth = e.kind === 'brute' ? 3 : 2;
      ctx.beginPath();
      ctx.ellipse(ex, ey + T * 0.3, T * (e.kind === 'brute' ? 0.55 : 0.38), T * (e.kind === 'brute' ? 0.22 : 0.15), 0, 0, Math.PI * 2);
      ctx.stroke();
      drawShadow(ctx, ex, ey + T * 0.3, T * (e.kind === 'brute' ? 0.6 : 0.4), 0.35);
      if (e.kind === 'brute') drawEnemy(ctx, ex, ey, T * 1.15, 'brute', '#7a4a8c', ie.face, { bob: ie.walk, flash: fl, lunge, windup: hitting ? 0.5 - lunge / 2 : 0 });
      else drawBug(ctx, ex, ey, T * 0.85, 'mite', ie.face, { bob: ie.walk || (now / 400) % 1, flash: fl, lunge, t: now });
      if (e.hp < e.hpMax) {
        const k = clamp01(e.hp / e.hpMax);
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(ex - T * 0.3, ey - T * 0.55, T * 0.6, 4);
        ctx.fillStyle = k < 0.35 ? '#ff5a4a' : '#ffd34a';
        ctx.fillRect(ex - T * 0.3, ey - T * 0.55, T * 0.6 * k, 4);
      }
    }
    this.einterp.keep(eKeys);
    this.tracers = this.tracers.filter((q) => now - q.t0 < 130);
    for (const q of this.tracers) {
      const k = (now - q.t0) / 130;
      ctx.strokeStyle = q.ore === 'fe' ? `rgba(190,225,255,${1 - k})` : `rgba(255,190,110,${1 - k})`;
      ctx.lineWidth = q.ore === 'fe' ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(q.x0 + (q.x1 - q.x0) * k * 0.5, q.y0 + (q.y1 - q.y0) * k * 0.5);
      ctx.lineTo(q.x1, q.y1);
      ctx.stroke();
    }
    {
      const hk = clamp01(s.coreHp / s.coreHpMax);
      const bx = s.core.x * T + 2;
      const by = s.core.y * T - 8;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(bx, by, T * 2 - 4, 6);
      ctx.fillStyle = hk < 0.3 ? `rgb(255,${80 + 60 * Math.sin(now / 120)},70)` : hk < 0.6 ? '#ffb347' : '#7dffa0';
      ctx.fillRect(bx, by, (T * 2 - 4) * hk, 6);
      if (TUNE.coreGun && s.enemies.length) {
        // コアの砲の向き
        const ccx = (s.core.x + 1) * T;
        const ccy = (s.core.y + 1) * T;
        const ang = game.coreAim;
        ctx.strokeStyle = '#2e333c';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(ccx, ccy);
        ctx.lineTo(ccx + Math.cos(ang) * T * 0.75, ccy + Math.sin(ang) * T * 0.75);
        ctx.stroke();
        ctx.strokeStyle = '#c9d3df';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    // 自分
    const p = s.player;
    const ip = this.interp.get('me', p.x, p.y, now);
    const mx = ip.x * T + T / 2;
    const my = ip.y * T + T / 2;
    const working = p.job === 'mine' || p.job === 'dig';
    const swing = working ? (p.work / (p.job === 'mine' ? TUNE.handT : TUNE.digT) + (now % 300) / 300) % 1 : 0;
    drawShadow(ctx, mx, my + T * 0.36, T * 0.4, 0.3);
    drawPlayer(ctx, mx, my, T * 0.62, { face: p.face, body: '#3a78c8', tool: 'pick', lamp: true, walk: ip.walk, swing, idle: now, squash: working ? Math.sin(swing * Math.PI) * 0.06 : 0 });
    if (p.n > 0 && p.carry) {
      for (let i = 0; i < Math.min(4, Math.ceil(p.n / 3)); i++) drawOreChunk(ctx, mx - 8 + i * 5, my - T * 0.55 - i * 2, 4, ORE_GEM[p.carry]);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.n}/${TUNE.carry}`, mx, my - T * 0.75);
    }
    if (p.job === 'wait') {
      ctx.fillStyle = '#ff9a6a';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('コア満杯で待ち', mx, my + T * 0.75);
    }
    hereMarker(ctx, mx, my + T * 0.38, T * 0.6, now);
    if (p.mx >= 0) glowFrame(ctx, p.mx * T + 3, p.my * T + 3, T - 6, T - 6, '#9ad8ff', 0.5 + 0.5 * Math.sin(now / 250), true);
    // 鉱脈の札（残りと尽きるまでの秒）
    for (const v of s.veins) {
      const lx = v.cx * T + T / 2;
      const ly = v.cy * T - T * 0.1;
      const dead = v.amt <= 0;
      const warn = !dead && v.eta >= 0 && v.eta < 60;
      ctx.font = 'bold 12px sans-serif';
      const txt = dead ? `${ORE_JA[v.ore]} 尽きた` : `${ORE_JA[v.ore]} ${v.amt}` + (TUNE.reveal && v.eta >= 0 ? (v.eta > 600 ? ' 10分以上' : ` あと${fmtT(v.eta)}`) : '');
      const w = ctx.measureText(txt).width + 10;
      ctx.fillStyle = dead ? 'rgba(30,30,30,0.7)' : warn ? `rgba(160,40,30,${0.75 + 0.2 * Math.sin(now / 150)})` : 'rgba(10,14,20,0.72)';
      ctx.fillRect(lx - w / 2, ly - 9, w, 18);
      ctx.strokeStyle = dead ? '#555' : ORE_GEM[v.ore];
      ctx.lineWidth = 1;
      ctx.strokeRect(lx - w / 2, ly - 9, w, 18);
      ctx.fillStyle = dead ? '#999' : '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, lx, ly);
      ctx.textBaseline = 'alphabetic';
    }
    // 線ごとの流れと上限（出口のベルトの上）
    const nLines = s.lines.filter((L) => L.drills > 0 || L.rate > 0).length;
    for (const L of s.lines) {
      if (L.drills <= 0 && L.rate <= 0) continue;
      const over = L.want > L.cap + 0.01;
      // 線が 6 本を越えたら、カーソルの近く（2 マス）と止まった・溢れた線だけ詳しく、他は使っている割合の数字だけ
      const near = Math.abs(this.cursor.x - L.x) + Math.abs(this.cursor.y - L.y) <= 2;
      const brief = nLines > 6 && !near && !L.jam && !over;
      // コアの周りで重ならないよう、出口から流れと逆の向きへ少しずらす
      const bd = game.bAtXY(L.x, L.y)?.dir ?? 0;
      const lx = L.x * T + T / 2 - DX[bd] * T * 0.75;
      const ly = L.y * T + T * 0.5 - DY[bd] * T * 0.75;
      const txt = L.jam === 'cap' ? (L.ore === 'mix' ? '混ざり・満杯で全部止' : '満杯で止') : brief ? `${Math.round((100 * L.want) / L.cap)}%` : `${L.rate.toFixed(1)}/${L.cap.toFixed(1)}秒 ド${L.drills}${over ? ' 溢れ' : ''}`;
      ctx.font = 'bold 10px sans-serif';
      const w = ctx.measureText(txt).width + 8;
      ctx.fillStyle = L.jam === 'cap' ? 'rgba(150,90,10,0.88)' : over || L.jam === 'line' ? 'rgba(150,30,30,0.85)' : 'rgba(10,30,20,0.8)';
      ctx.fillRect(lx - w / 2, ly - 7, w, 14);
      // 使っている割合（ドリル全部の流れ／上限）の細い棒
      const k = clamp01(L.want / L.cap);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(lx - w / 2, ly + 7, w, 3);
      ctx.fillStyle = over ? '#ff5a4a' : k > 0.85 ? '#ffd34a' : '#7dffa0';
      ctx.fillRect(lx - w / 2, ly + 7, w * k, 3);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, lx, ly);
      ctx.textBaseline = 'alphabetic';
    }
    // コア→ロケットの運び
    this.flies = this.flies.filter((f) => now - f.t0 < 500);
    for (const f of this.flies) {
      const k = (now - f.t0) / 500;
      if (k < 0) continue;
      const x = f.x0 + (f.x1 - f.x0) * k;
      const y = f.y0 + (f.y1 - f.y0) * k - Math.sin(k * Math.PI) * T * 1.2;
      drawOreChunk(ctx, x, y, 5, ORE_GEM[f.ore]);
    }
    this.parts.draw(ctx, 0, 0);
    // 打ち上げ前の 15 秒は暗くなり、ロケット・コア・ドリル・自分の明かりだけ
    const waveDark = s.enemies.length || s.spawnQ.length ? 0.45 : 0;
    const dark = Math.max(waveDark, r && left < 15 ? 0.62 * clamp01((15 - left) / 4) : 0);
    if (dark > 0) {
      const spots: LightSpot[] = [
        { x: px, y: py, r: T * 3.2, flicker: 0.15 },
        { x: (s.core.x + 1) * T, y: (s.core.y + 1) * T, r: T * 2.6 },
        { x: mx, y: my, r: T * 1.8 },
      ];
      for (const b of s.buildings) if (b.kind === 'drill' && b.st === 'run') spots.push({ x: b.x * T + T / 2, y: b.y * T + T / 2, r: T * 1.1, power: 0.8 });
      for (const b of s.buildings) if (b.kind === 'tur') spots.push({ x: b.x * T + T / 2, y: b.y * T + T / 2, r: T * TUNE.turRange * 0.75, power: b.ammo.length ? 0.9 : 0.4, flicker: 0.1 });
      for (const e of s.enemies) spots.push({ x: e.x * T + T / 2, y: e.y * T + T / 2, r: T * 0.7, power: 0.5 });
      this.light.draw(ctx, 0, 0, BW, BH, dark, '#0a0e1e', spots, now);
    }
    this.floats.draw(ctx, 0, 0);
    if (this.hurtEdge > 0) {
      this.hurtEdge = Math.max(0, this.hurtEdge - dt * 2.5);
      const g = ctx.createRadialGradient(BW / 2, BH / 2, BH * 0.35, BW / 2, BH / 2, BW * 0.62);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,20,20,${0.45 * this.hurtEdge})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, BW, BH);
    }
    // カーソル
    this.drawCursor(ctx, s, game, now);
    ctx.restore();
    // 節目の帯
    const bn = this.banners.get(now, 2200, 5000, s.tick * 100);
    if (bn) {
      const k = bn.k;
      const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = clamp01(a);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(0, BH / 2 - 30, BW, 60);
      ctx.fillStyle = bn.b.color;
      ctx.font = `bold ${Math.round(26 * (0.8 + 0.2 * clamp01(a)))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(bn.b.text + (bn.b.n > 1 ? ` ×${bn.b.n}` : ''), BW / 2, BH / 2);
      ctx.restore();
    }
    // 打ち上げの後の戦績カード（6 秒）
    const cd = s.card;
    if (cd && s.tick - cd.tick < 60 && !s.over) {
      const k = (s.tick - cd.tick) / 60;
      const a = k < 0.08 ? easeOutBack(k / 0.08) : k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
      const cw = 300;
      const chh = 96;
      const cx0 = 10;
      const cy0 = 10 - (1 - clamp01(a)) * 30;
      ctx.save();
      ctx.globalAlpha = clamp01(a);
      ctx.fillStyle = 'rgba(12,16,24,0.9)';
      ctx.fillRect(cx0, cy0, cw, chh);
      ctx.strokeStyle = cd.ok ? '#7dffa0' : '#ff5a4a';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx0, cy0, cw, chh);
      ctx.textAlign = 'left';
      ctx.fillStyle = cd.ok ? '#7dffa0' : '#ff7a6a';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`打ち上げ ${cd.idx + 1} ${cd.ok ? `成功 +${cd.pts.toFixed(1)}点` : '積み不足'}`, cx0 + 10, cy0 + 20);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#e8ecf2';
      ctx.fillText(`この便の間: 掘った ${cd.mined}・積んだ ${cd.loaded}${cd.extra ? `（余分 ${cd.extra}）` : ''}`, cx0 + 10, cy0 + 40);
      ctx.fillStyle = cd.capSec > 15 ? '#ffb04a' : '#cfd6e0';
      ctx.fillText(`コアが満杯で止まった ${cd.capSec} 秒`, cx0 + 10, cy0 + 58);
      const ratio = cd.flowPrev > 0 ? cd.flow / cd.flowPrev : 0;
      ctx.fillStyle = ratio >= 1.5 ? '#ffd34a' : ratio > 0 && ratio < 0.8 ? '#ff8a6a' : '#cfd6e0';
      ctx.font = ratio >= 1.5 ? 'bold 13px sans-serif' : '12px sans-serif';
      ctx.fillText(`流れ ${cd.flow}/分${ratio > 0 ? `（前の便の ×${ratio.toFixed(1)}）` : ''}`, cx0 + 10, cy0 + 78);
      ctx.restore();
    }
    if (s.over) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(BW / 2 - 250, BH / 2 + 40, 500, 70);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${s.metrics.win ? '完走' : '失敗'} — ${s.metrics.score.toFixed(1)}点（成功 ${s.metrics.met}/${s.metrics.launches}）`, BW / 2, BH / 2 + 68);
      ctx.font = '13px sans-serif';
      ctx.fillText('N でもう一度', BW / 2, BH / 2 + 92);
    }
    this.drawPanel(ctx, s, game, now);
    this.drawLegendBar(ctx);
    this.drawStrip(ctx, s, now);
  }

  /** 最後に tick を進めた時刻（ベルトの上の補間用） */
  tickAt = 0;

  private drawBuilding(ctx: CanvasRenderingContext2D, s: GameState, b: Building, now: number, game: Game): void {
    const x = b.x * T;
    const y = b.y * T;
    const fl = this.flash.level('b' + b.x + ',' + b.y, now, 160);
    if (b.kind === 'belt') {
      const jam = b.st === 'full' ? 0.5 + 0.5 * Math.sin(now / 140) : 0;
      drawBelt(ctx, x, y, T, b.dir, b.st === 'full' ? 0 : now / (TUNE.beltT * 100), jam);
    } else if (b.kind === 'drill') {
      // 刃は残りの一番多い隣へ向ける
      let aim = Math.PI / 2;
      let best = -1;
      for (let d = 0; d < 4; d++) {
        const X = b.x + DX[d];
        const Y = b.y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const t = s.tiles[Y * W + X];
        if (t.t === 'ore' && t.amt > best && t.ore === s.tiles[b.y * W + b.x].ore) {
          best = t.amt;
          aim = Math.atan2(DY[d], DX[d]);
        }
      }
      const hit = this.flash.level('d' + b.x + ',' + b.y, now, 90);
      ctx.save();
      if (hit) ctx.translate(Math.sin(now) * 1.2, 0);
      drawDrill(ctx, x, y, T, aim, b.st === 'run' ? now : 0, b.st === 'run', b.buf.length / 2);
      ctx.restore();
      if (b.st !== 'run') {
        // 止まった理由を分ける: 尽（灰）・満（コアが満杯、橙）・詰（線が溢れた、赤）
        const capWhy = b.st === 'full' && b.why === 'cap';
        ctx.fillStyle = b.st === 'build' ? 'rgba(60,90,140,0.9)' : b.st === 'nopow' ? 'rgba(120,60,150,0.9)' : b.st === 'empty' ? 'rgba(40,40,40,0.85)' : capWhy ? `rgba(220,140,30,${0.8 + 0.15 * Math.sin(now / 130)})` : `rgba(200,50,40,${0.75 + 0.2 * Math.sin(now / 130)})`;
        ctx.beginPath();
        ctx.arc(x + T - 8, y + 8, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.st === 'build' ? '組' : b.st === 'nopow' ? '電' : b.st === 'empty' ? '尽' : capWhy ? '満' : '詰', x + T - 8, y + 8);
        if (b.st === 'build' && b.bt > 0) {
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(x + 4, y + T - 7, T - 8, 4);
          ctx.fillStyle = '#9ad8ff';
          ctx.fillRect(x + 4, y + T - 7, (T - 8) * clamp01(b.prog / b.bt), 4);
        }
        ctx.textBaseline = 'alphabetic';
      }
    } else if (b.kind === 'tur') {
      const fed = game.coreFed(b);
      drawTurret(ctx, x, y, T, b.aim, b.ammo.length > 0);
      // 弾の数（銅は橙・鉄は青の粒）
      for (let i = 0; i < b.ammo.length; i++) {
        ctx.fillStyle = ORE_GEM[b.ammo[i]];
        ctx.fillRect(x + 3 + (i % 6) * 5, y + T - 9 + Math.floor(i / 6) * 4, 4, 3);
      }
      if (!b.ammo.length) {
        ctx.fillStyle = `rgba(200,50,40,${0.75 + 0.2 * Math.sin(now / 130)})`;
        ctx.beginPath();
        ctx.arc(x + T - 8, y + 8, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('空', x + T - 8, y + 8);
        ctx.textBaseline = 'alphabetic';
      }
      // v0.3.0: 砲台ごとの撃破数（左上の小さな札、倒した瞬間に弾む）
      if (b.made > 0) {
        const pop = this.flash.level('k' + b.x + ',' + b.y, now, 400);
        const lbl = `★${b.made}`;
        ctx.font = `bold ${10 + Math.round(pop * 4)}px sans-serif`;
        const tw = ctx.measureText(lbl).width;
        ctx.fillStyle = 'rgba(20,16,10,0.75)';
        ctx.fillRect(x + T / 2 - tw / 2 - 3, y - 9, tw + 6, 13);
        ctx.fillStyle = pop > 0 ? '#fff6c8' : '#ffd34a';
        ctx.textAlign = 'center';
        ctx.fillText(lbl, x + T / 2, y + 1);
      }
      if (fed) {
        ctx.fillStyle = 'rgba(255,211,74,0.9)';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('給', x + 2, y + 10);
      }
      // 射程（カーソルが近い時と波の間）
      const near = Math.abs(this.cursor.x - b.x) + Math.abs(this.cursor.y - b.y) <= 1;
      if (near || s.enemies.length) {
        ctx.strokeStyle = near ? 'rgba(154,216,255,0.6)' : 'rgba(154,216,255,0.18)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(x + T / 2, y + T / 2, TUNE.turRange * T, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else {
      drawSupplyCrate(ctx, x + T / 2, y + T / 2, T * 0.95, now);
      if (b.linked) {
        ctx.strokeStyle = 'rgba(255,211,74,0.7)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 2, y + 2, T - 4, T - 4);
        if (TUNE.boxMode === 2) {
          // 預かっている数（満杯の鉱石の受け皿）
          const k = b.buf.length / TUNE.boxCap;
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(x + 3, y + T - 7, T - 6, 4);
          ctx.fillStyle = k >= 1 ? '#ff6a4a' : '#ffd34a';
          ctx.fillRect(x + 3, y + T - 7, (T - 6) * k, 4);
          if (b.buf.length) {
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(`預${b.buf.length}`, x + T / 2, y + 10);
          }
        }
      } else {
        ctx.fillStyle = '#ff9a6a';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('つながっていない', x + T / 2, y - 2);
      }
    }
    if (b.hp < b.hpMax) {
      const k = clamp01(b.hp / b.hpMax);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x + 3, y + 1, T - 6, 4);
      ctx.fillStyle = k < 0.4 ? '#ff5a4a' : '#ffb347';
      ctx.fillRect(x + 3, y + 1, (T - 6) * k, 4);
    }
    if (fl > 0) {
      ctx.fillStyle = `rgba(255,255,255,${0.5 * fl})`;
      ctx.fillRect(x, y, T, T);
    }
  }

  /** 波の予告を盤の上に: 口の矢印（来る口だけ強く）・来る道の点線（40 秒前から）・波の間は敵の残り */
  private drawWaveOnBoard(ctx: CanvasRenderingContext2D, s: GameState, game: Game, now: number): void {
    const wv = s.wave;
    const sec = wv ? (wv.at - s.tick) / 10 : 999;
    const sig = s.buildings.filter((b) => b.kind !== 'belt').map((b) => b.y * W + b.x).join(',') + '|' + s.metrics.dug;
    if (this.pathCache.sig !== sig) this.pathCache = { sig, cells: game.enemyPaths() };
    game.gates.forEach((g, i) => {
      const on = !!wv && wv.lane === i;
      const k = on ? clamp01((60 - sec) / 60) : 0;
      const gx = g.x * T + T / 2;
      const gy = g.y * T + T / 2;
      ctx.save();
      ctx.fillStyle = on ? `rgba(255,${90 + 60 * Math.sin(now / 150)},60,${0.5 + 0.4 * k})` : 'rgba(120,120,120,0.35)';
      ctx.beginPath();
      ctx.moveTo(gx - T * 0.45, gy);
      ctx.lineTo(gx + T * 0.2, gy - T * 0.42);
      ctx.lineTo(gx + T * 0.2, gy + T * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
    if (wv && sec <= 40) {
      // 来る口からの道（道は両方の口の分が並ぶので、来る口の分だけ）
      const cells = this.pathCache.cells;
      const g = game.gates[wv.lane];
      let start = cells.findIndex((c) => c === g.y * W + g.x);
      if (start < 0) start = 0;
      let end = cells.length;
      for (let i = start + 1; i < cells.length; i++) if (game.gates.some((q) => q.y * W + q.x === cells[i])) {
        end = i;
        break;
      }
      const a = 0.25 + 0.35 * clamp01((40 - sec) / 40);
      for (let i = start; i < end; i++) {
        const c = cells[i];
        const ph = ((now / 120 - i) % 8 + 8) % 8;
        if (ph > 3) continue;
        ctx.fillStyle = `rgba(255,110,80,${a})`;
        ctx.beginPath();
        ctx.arc((c % W) * T + T / 2, ((c / W) | 0) * T + T / 2, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      const gx = g.x * T;
      const gy = g.y * T;
      const txt = `波${wv.idx + 1} あと${Math.max(0, Math.ceil(sec))}秒 小${wv.bugs} 大${wv.brutes}`;
      ctx.font = 'bold 12px sans-serif';
      const w = ctx.measureText(txt).width + 10;
      ctx.fillStyle = `rgba(150,30,25,${0.8 + 0.15 * Math.sin(now / 140)})`;
      ctx.fillRect(gx - w + T * 0.2, gy - 22, w, 18);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(txt, gx - w / 2 + T * 0.2, gy - 9);
    }
  }

  /** 盤の下の帯: 次の波の予告（強さ＝基本＋熱＋延期）・熱の棒・弾の見積もり・波の記録 */
  private drawStrip(ctx: CanvasRenderingContext2D, s: GameState, now: number): void {
    const y0 = BH + LEG;
    ctx.fillStyle = '#191c23';
    ctx.fillRect(0, y0, BW + PANEL, STRIP);
    const X = 12;
    let y = y0 + 8;
    ctx.textAlign = 'left';
    const wv = s.wave;
    if (!TUNE.waveOn) {
      ctx.fillStyle = '#8a93a0';
      ctx.font = '14px sans-serif';
      ctx.fillText('波なし（対照）', X, y + 18);
      return;
    }
    // 次の波のカード
    const cw = 470;
    ctx.fillStyle = 'rgba(70,24,22,0.85)';
    ctx.fillRect(X, y, cw, STRIP - 16);
    ctx.strokeStyle = '#ff7a5a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(X + 0.5, y + 0.5, cw - 1, STRIP - 17);
    if (wv) {
      const sec = (wv.at - s.tick) / 10;
      ctx.fillStyle = '#ffd0c0';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`次の波 ${wv.idx + 1}/${TUNE.nLaunch - 1}  あと ${fmtT(Math.max(0, sec))}  ${LANE_JA[wv.lane]}から`, X + 10, y + 24);
      ctx.font = 'bold 15px sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(`強さ ${wv.base + wv.heat + wv.pen} ＝ 基本 ${wv.base} ＋ 熱 ${wv.heat}${wv.pen ? ` ＋ 延期 ${wv.pen}` : ''}`, X + 10, y + 48);
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#ffd34a';
      ctx.fillText(`小さい敵 ${wv.bugs}・大きい敵 ${wv.brutes}（体力 合計 ${wv.hp}）`, X + 10, y + 70);
      const pow = s.ammoPow.tur + s.ammoPow.core;
      const ok = pow >= wv.hp * 1.2;
      ctx.fillStyle = ok ? '#a8e6b8' : `rgb(255,${120 + 50 * Math.sin(now / 160)},90)`;
      ctx.font = 'bold 14px sans-serif';
      const coreLbl = s.gunPool >= 0 ? `コアの弾倉 ${Math.round(s.ammoPow.core)}` : `打ち上げ後に残るコア ${Math.round(s.ammoPow.core)}`;
      if (!ok) {
        // v0.3.0: 足りない時は帯を赤く「弾倉 n ＜ 敵の体力 m」
        ctx.fillStyle = `rgba(200,40,30,${0.35 + 0.15 * Math.sin(now / 160)})`;
        ctx.fillRect(X + 4, y + 78, cw - 8, 22);
        ctx.fillStyle = '#fff';
        ctx.fillText(`弾 ${Math.round(pow)} ＜ 敵の体力 ${wv.hp}（砲台 ${Math.round(s.ammoPow.tur)}＋${coreLbl}）${s.gunPool >= 0 ? ' 弾倉は閉じた' : ' 積む前に残す？'}`, X + 10, y + 94);
      } else ctx.fillText(`弾の見積もり ${Math.round(pow)}（砲台 ${Math.round(s.ammoPow.tur)}＋${coreLbl}） 足りる`, X + 10, y + 94);
    } else {
      ctx.fillStyle = '#a8e6b8';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(s.enemies.length ? `最後の波の残り ${s.enemies.length}` : 'もう波は来ない — 最後の便を積むだけ', X + 10, y + 30);
    }
    // 熱の棒
    const hx = X + cw + 14;
    const hw = 300;
    ctx.fillStyle = '#ffb08a';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`熱 ${s.heat.toFixed(1)}（積むと上がる・毎秒 ${(TUNE.heatCool * 10).toFixed(1)} 冷める）`, hx, y + 18);
    const hk = clamp01(s.heat / 40);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(hx, y + 26, hw, 16);
    const gr = ctx.createLinearGradient(hx, 0, hx + hw, 0);
    gr.addColorStop(0, '#ffb347');
    gr.addColorStop(1, '#ff3a2a');
    ctx.fillStyle = gr;
    ctx.fillRect(hx, y + 26, hw * hk, 16);
    ctx.fillStyle = '#cfd6e0';
    ctx.font = '12px sans-serif';
    ctx.fillText(`注文の分 1 個 +${TUNE.heatPer}・余分 1 個 +${TUNE.heatExtra}。波が出ると ${Math.round(TUNE.heatKeep * 100)}% に`, hx, y + 58);
    ctx.fillText(`コア 耐久 ${Math.ceil(s.coreHp)}/${s.coreHpMax}（敵がいない間は少しずつ直る）`, hx, y + 76);
    if (s.ghosts.length) {
      // v0.2.0: 踏み壊された線を 1 手でまとめて直す
      const n = s.ghosts.length;
      ctx.fillStyle = `rgba(160,100,20,${0.8 + 0.2 * Math.sin(now / 150)})`;
      ctx.fillRect(hx, y + 82, hw, 18);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`F 壊された線を直す（${n} マス・銅 ${n * TUNE.beltCost}）`, hx + 6, y + 95);
      this.buttons.push({ x: hx, y: y + 82, w: hw, h: 18, act: 'fix' });
    } else ctx.fillText(`倒した ${s.metrics.kills}・壊された建物 ${s.metrics.smashed}`, hx, y + 94);
    // 波の記録
    let lx = hx + hw + 20;
    ctx.fillStyle = '#e8ecf2';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('波の記録（強さ・コアの傷）', lx, y + 18);
    let yy = y + 26;
    for (const l of this.waveLog.slice(-6)) {
      ctx.fillStyle = l.leak <= 0 ? '#2f6a3f' : l.leak < 30 ? '#7a5f1a' : '#7a2a24';
      ctx.fillRect(lx, yy, 90, 15);
      ctx.fillStyle = '#fff';
      ctx.font = '11px sans-serif';
      ctx.fillText(`波${l.idx + 1} 強${l.str} ${l.leak <= 0 ? '無傷' : '−' + l.leak}`, lx + 4, yy + 11);
      yy += 17;
      if (yy > y0 + STRIP - 20) {
        yy = y + 26;
        lx += 96;
      }
    }
  }

  private drawCursor(ctx: CanvasRenderingContext2D, s: GameState, game: Game, now: number): void {
    const c = this.cursor;
    const x = c.x * T;
    const y = c.y * T;
    const t = s.tiles[c.y * W + c.x];
    let why: string | null = null;
    if (this.tool === 'hand') why = t.t === 'rock' ? null : t.t === 'ore' && t.amt > 0 && !game.bAtXY(c.x, c.y) ? null : '岩か鉱石を選ぶ';
    else why = game.canBuild(this.tool, c.x, c.y);
    const ok = !why;
    ctx.save();
    ctx.globalAlpha = 0.55;
    if (ok && this.tool === 'belt') drawBelt(ctx, x, y, T, this.dir, now / 600, 0);
    else if (ok && this.tool === 'drill') drawDrill(ctx, x, y, T, 0, now, true, 0);
    else if (ok && this.tool === 'box') drawSupplyCrate(ctx, x + T / 2, y + T / 2, T * 0.9, now);
    else if (ok && this.tool === 'tur') {
      drawTurret(ctx, x, y, T, Math.PI, true);
      ctx.strokeStyle = 'rgba(154,216,255,0.8)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(x + T / 2, y + T / 2, TUNE.turRange * T, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    ctx.strokeStyle = ok ? '#7dffa0' : '#ff6a5a';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, T - 2, T - 2);
    // 札
    let label = TOOL_JA[this.tool];
    if (this.tool === 'hand') label = t.t === 'rock' ? '崩す（1.5秒）' : '手で掘る';
    if (this.tool === 'box' && ok) label += TUNE.boxMode === 2 ? `（満杯の鉱石を${TUNE.boxCap}個まで預かる）` : `（容量 +${TUNE.boxCap}）`;
    if (this.tool === 'tur' && ok) {
      let fed = false;
      for (let d = 0; d < 4; d++) {
        const X = c.x + DX[d];
        const Y = c.y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const b = game.bAtXY(X, Y);
        if (s.tiles[Y * W + X].t === 'core' || (b && b.kind === 'box' && b.linked)) fed = true;
      }
      const fedN = s.buildings.filter((q) => q.kind === 'tur' && game.coreFed(q)).length;
      label += fed && fedN < TUNE.feedMax ? `（コアの隣＝コアの弾倉から取る ${fedN + 1}/${TUNE.feedMax}台目）` : fed ? `（コアから取れるのは ${TUNE.feedMax} 台まで。隣のベルトから抜く）` : '（隣のベルトを流れる鉱石を抜いて弾にする）';
    }
    if (this.tool === 'drill' && ok) {
      // 十字の残り
      let n = 0;
      for (let d = -1; d < 4; d++) {
        const X = d < 0 ? c.x : c.x + DX[d];
        const Y = d < 0 ? c.y : c.y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = s.tiles[Y * W + X];
        if (q.t === 'ore' && q.ore === t.ore) n += q.amt;
      }
      label += ` 十字に${n}個・${(10 / TUNE.drillT).toFixed(1)}個/秒`;
    }
    if (why) label += `（${why}）`;
    ctx.font = '12px sans-serif';
    const w = ctx.measureText(label).width + 10;
    const lx = Math.min(BW - w - 2, Math.max(2, x + T / 2 - w / 2));
    const ly = y > 30 ? y - 20 : y + T + 4;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(lx, ly, w, 17);
    ctx.fillStyle = ok ? '#dfffe6' : '#ffd0c8';
    ctx.textAlign = 'left';
    ctx.fillText(label, lx + 5, ly + 13);
  }

  private drawPanel(ctx: CanvasRenderingContext2D, s: GameState, game: Game, now: number): void {
    const X = BW + 10;
    let y = 12;
    const w = PANEL - 20;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e8ecf2';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`流れの砦  ${fmtT(s.tick / 10)}`, X, y + 12);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#ffd34a';
    ctx.fillText(`点 ${s.metrics.score.toFixed(1)}   失敗 ${s.strikes}/${TUNE.maxStrikes}`, X + 170, y + 12);
    y += 26;
    // 今のロケット
    const r = s.rocket;
    if (r) {
      const left = (r.order.at - s.tick) / 10;
      const ok = r.order.need.cu <= r.loaded.cu && r.order.need.fe <= r.loaded.fe;
      ctx.fillStyle = ok ? 'rgba(40,90,50,0.8)' : left < 30 ? `rgba(110,30,30,${0.75 + 0.2 * Math.sin(now / 160)})` : 'rgba(30,38,52,0.9)';
      ctx.fillRect(X, y, w, TUNE.delayOn ? 118 : 96);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`打ち上げ ${r.order.idx + 1}/${TUNE.nLaunch}  あと ${fmtT(Math.max(0, left))}`, X + 8, y + 20);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#ffd34a';
      ctx.fillText(`成功で ${r.order.pts} 点`, X + 220, y + 20);
      let yy = y + 34;
      for (const o of ['cu', 'fe'] as Ore[]) {
        const need = r.order.need[o];
        if (need <= 0) {
          ctx.fillStyle = '#8a93a0';
          ctx.font = '12px sans-serif';
          ctx.fillText(`${ORE_JA[o]} この便は不要`, X + 14, yy + 12);
          yy += 20;
          continue;
        }
        const k = clamp01(r.loaded[o] / need);
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(X + 8, yy, w - 16, 16);
        ctx.fillStyle = k >= 1 ? '#5fdc7f' : ORE_GEM[o];
        ctx.fillRect(X + 8, yy, (w - 16) * k, 16);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(`${ORE_JA[o]} 積んだ ${r.loaded[o]} / ${need}`, X + 14, yy + 12);
        yy += 20;
      }
      // 積むボタン
      for (const [i, o] of (['cu', 'fe'] as Ore[]).entries()) {
        const bx = X + 8 + i * ((w - 16) / 2);
        const bw = (w - 16) / 2 - 4;
        const can = s.core.stock[o] > 0;
        ctx.fillStyle = can ? '#2f5f8f' : '#333a44';
        ctx.fillRect(bx, yy, bw, 18);
        ctx.fillStyle = '#fff';
        ctx.font = '12px sans-serif';
        // v0.2.0: 積む瞬間に熱の値段を見せる（余分は重い）
        const nn = Math.min(10, s.core.stock[o]);
        const hh = game.loadHeat(o, nn);
        const dm = Math.floor(s.heat + hh) - Math.floor(s.heat);
        const over = r.loaded[o] >= r.order.need[o];
        ctx.fillText(nn > 0 && hh > 0 ? `${i === 0 ? 'Z' : 'X'} ${ORE_JA[o]}10` : `${i === 0 ? 'Z' : 'X'} ${ORE_JA[o]}を10積む`, bx + 6, yy + 13);
        if (nn > 0 && hh > 0) {
          ctx.fillStyle = over ? '#ff9a7a' : '#ffd0a0';
          ctx.font = over ? 'bold 11px sans-serif' : '11px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`熱+${hh.toFixed(1)}${dm > 0 ? `（波+${dm}）` : ''}`, bx + bw - 4, yy + 13);
          ctx.textAlign = 'left';
        }
        this.buttons.push({ x: bx, y: yy, w: bw, h: 18, act: 'load' + o });
      }
      // 延期（1 ランに 1 回）
      if (TUNE.delayOn) {
        const why = game.canDelay();
        const used = s.delayed >= 0;
        const yb = yy + 22;
        ctx.fillStyle = why ? '#333a44' : left < 30 ? `rgba(150,90,20,${0.8 + 0.2 * Math.sin(now / 140)})` : '#5a4a2a';
        ctx.fillRect(X + 8, yb, w - 16, 18);
        ctx.fillStyle = why ? '#8a93a0' : '#fff';
        ctx.font = '12px sans-serif';
        ctx.fillText(used ? (s.delayed === r.order.idx ? `延期した便（波も遅れて来る・強さ +${TUNE.delayWave}）` : '延期は使った（1 ランに 1 回）') : `V 延期 +${TUNE.delayT / 10}秒（波も遅れて +${TUNE.delayWave}・1回）${why && !used ? ' ' + why : ''}`, X + 14, yb + 13);
        this.buttons.push({ x: X + 8, y: yb, w: w - 16, h: 18, act: 'delay' });
      }
      y += TUNE.delayOn ? 126 : 104;
    }
    // 次の注文
    if (s.next) {
      ctx.fillStyle = 'rgba(30,38,52,0.6)';
      ctx.fillRect(X, y, w, 24);
      ctx.fillStyle = '#9ad8ff';
      ctx.font = '12px sans-serif';
      ctx.fillText(`次 ${s.next.idx + 1}: 銅 ${s.next.need.cu}・鉄 ${s.next.need.fe}（${fmtT(s.next.at / 10)}）`, X + 8, y + 16);
      y += 30;
    }
    // コアの在庫と容量
    ctx.fillStyle = '#e8ecf2';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`コア Lv${s.core.lv}  容量 ${TUNE.capOn ? s.core.cap : '∞'}`, X, y + 12);
    const canUp = s.core.lv < TUNE.upMax && s.core.stock.fe >= TUNE.upCost;
    ctx.fillStyle = canUp ? '#7a5f1a' : '#333a44';
    ctx.fillRect(X + 170, y, w - 170, 18);
    ctx.fillStyle = '#fff';
    ctx.font = '12px sans-serif';
    ctx.fillText(s.core.lv < TUNE.upMax ? `U 強化 鉄${TUNE.upCost} +${TUNE.capUp}` : '強化 最大', X + 176, y + 13);
    this.buttons.push({ x: X + 170, y, w: w - 170, h: 18, act: 'upgrade' });
    y += 22;
    for (const o of ['cu', 'fe'] as Ore[]) {
      const k = TUNE.capOn ? clamp01(s.core.stock[o] / s.core.cap) : 0;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(X, y, w, 18);
      ctx.fillStyle = k >= 1 ? `rgb(230,${70 + 40 * Math.sin(now / 150)},60)` : ORE_GEM[o];
      ctx.fillRect(X, y, w * k, 18);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`${ORE_JA[o]} ${s.core.stock[o]}${TUNE.capOn ? '/' + s.core.cap : ''}   流れ ${(s.flow[o] * 60).toFixed(0)}/分${k >= 1 ? '  満杯！' : ''}`, X + 6, y + 13);
      y += 22;
    }
    // 掘れる残り／残りの注文（余分を送ると最後の便が足りなくなるかの見積もり）
    // 「最後の便まで」のカード（今の便のカードと分ける）
    const nB = ORES.filter((o) => s.budget[o].need > 0 || s.budget[o].have > 0).length;
    ctx.fillStyle = 'rgba(40,34,60,0.75)';
    ctx.fillRect(X, y + 2, w, 18 + nB * 16);
    ctx.strokeStyle = 'rgba(180,160,255,0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(X + 0.5, y + 2.5, w - 1, 17 + nB * 16);
    ctx.fillStyle = '#c9bfff';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('最後の便まで（鉱脈の残り＋コア＋倉庫）', X + 6, y + 15);
    y += 18;
    for (const o of ['cu', 'fe'] as Ore[]) {
      const bg = s.budget[o];
      if (bg.need <= 0 && bg.have <= 0) continue;
      const spare = bg.have - bg.need;
      ctx.fillStyle = spare < 0 ? `rgb(255,${110 + 40 * Math.sin(now / 160)},90)` : spare < 60 ? '#ffd34a' : '#a8e6b8';
      ctx.font = '12px sans-serif';
      ctx.fillText(`${ORE_JA[o]} 残り ${bg.have}／注文 ${bg.need} → ${spare >= 0 ? `余分 ${spare} まで` : `${-spare} 足りない！`}`, X + 8, y + 12);
      y += 16;
    }
    y += 4;
    // 鉱脈の一覧（残りの秒の短い順）
    y += 4;
    ctx.fillStyle = '#e8ecf2';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('掘っている鉱脈（尽きるまで）', X, y + 12);
    y += 18;
    const vs = s.veins.filter((v) => v.drills > 0 || (v.rate > 0 && v.amt > 0)).sort((a, b) => (a.eta < 0 ? 1e9 : a.eta) - (b.eta < 0 ? 1e9 : b.eta));
    for (const v of vs.slice(0, 3)) {
      const warn = v.eta >= 0 && v.eta < 60;
      ctx.fillStyle = warn ? '#ff8a6a' : '#cfd6e0';
      ctx.font = '12px sans-serif';
      ctx.fillText(`${ORE_JA[v.ore]} 残り${v.amt}  ドリル${v.drills}  ${v.rate.toFixed(1)}/秒  ${TUNE.reveal && v.eta >= 0 ? 'あと' + fmtT(v.eta) : ''}`, X + 4, y + 12);
      y += 16;
    }
    if (!vs.length) {
      ctx.fillStyle = '#8a93a0';
      ctx.fillText('（まだ無い — 手で掘るかドリルを置く）', X + 4, y + 12);
      y += 16;
    }
    // 道具
    y = Math.max(y + 6, BH + LEG + STRIP - 150);
    ctx.fillStyle = '#e8ecf2';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`置く物（R で向き ${'↑→↓←'[this.dir]}）`, X, y + 12);
    y += 18;
    TOOLS.forEach((tl, i) => {
      const bx = X + (i % 2) * (w / 2);
      const by = y + Math.floor(i / 2) * 26;
      const sel = this.tool === tl;
      ctx.fillStyle = sel ? '#3d6a3d' : '#2a313c';
      ctx.fillRect(bx, by, w / 2 - 4, 22);
      ctx.fillStyle = '#fff';
      ctx.font = '12px sans-serif';
      ctx.fillText(`${i + 1} ${TOOL_JA[tl]}`, bx + 6, by + 15);
      this.buttons.push({ x: bx, y: by, w: w / 2 - 4, h: 22, act: 'tool' + i });
    });
    y += 82;
    // 戦績（打ち上げごと）
    ctx.font = '11px sans-serif';
    let lx = X;
    for (const l of this.log.slice(-7)) {
      ctx.fillStyle = l.ok ? '#5fdc7f' : '#ff5a4a';
      ctx.fillRect(lx, y, 38, 16);
      ctx.fillStyle = '#111';
      ctx.fillText(`${l.idx + 1}${l.ok ? '○' : '×'}${l.ok ? l.pts.toFixed(0) : ''}`, lx + 4, y + 12);
      lx += 41;
    }
  }

  private drawLegendBar(ctx: CanvasRenderingContext2D): void {
    const y = BH + 8;
    ctx.fillStyle = '#1d2027';
    ctx.fillRect(0, BH, BW + PANEL, LEG);
    drawLegend(ctx, 8, y, 20, [
      { label: '自分（手で掘る）', draw: (c, lx, ly, sz) => drawPlayer(c, lx + sz / 2, ly + sz / 2, sz, { body: '#3a78c8', tool: 'pick' }) },
      { label: '土', draw: (c, lx, ly, sz) => tileDirt(c, lx, ly, sz, 1, 1) },
      { label: '岩（崩せる）', draw: (c, lx, ly, sz) => tileRock(c, lx, ly, sz, 2, 1, '#6c6a66') },
      { label: '銅の鉱石', draw: (c, lx, ly, sz) => tileOre(c, lx, ly, sz, 3, 1, ORE_GEM.cu) },
      { label: '鉄の鉱石', draw: (c, lx, ly, sz) => tileOre(c, lx, ly, sz, 4, 1, ORE_GEM.fe) },
      { label: 'ドリル', draw: (c, lx, ly, sz) => drawDrill(c, lx, ly, sz, 0, 0, true, 0) },
      { label: 'ベルト', draw: (c, lx, ly, sz) => drawBelt(c, lx, ly, sz, 1, 0, 0) },
      { label: '倉庫', draw: (c, lx, ly, sz) => drawSupplyCrate(c, lx + sz / 2, ly + sz / 2, sz, 0) },
      { label: '砲台', draw: (c, lx, ly, sz) => drawTurret(c, lx, ly, sz, Math.PI, true) },
      { label: '小さい敵', draw: (c, lx, ly, sz) => drawBug(c, lx + sz / 2, ly + sz / 2, sz * 0.9, 'mite', -1, {}) },
      { label: '大きい敵（ベルトを踏み壊す）', draw: (c, lx, ly, sz) => drawEnemy(c, lx + sz / 2, ly + sz / 2, sz, 'brute', '#7a4a8c', -1, {}) },
      { label: 'コア', draw: (c, lx, ly, sz) => drawCore(c, lx, ly, sz / 2, 0, 0, 0, 0) },
      { label: 'ロケット', draw: (c, lx, ly, sz) => drawDropship(c, lx + sz / 2, ly + sz / 2, sz * 0.5, 0, 0) },
    ], BW + PANEL - 16);
    void shade;
  }
}
