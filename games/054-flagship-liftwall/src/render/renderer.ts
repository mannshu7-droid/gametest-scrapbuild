/**
 * 054-flagship-liftwall の描画（横から見た地下と地上）。core の state を読むだけで、規則には触らない。
 * 毎フレーム描く（startLoop）。カメラは自分を追う（横も縦も）。上の細い帯に地上全体（壁・堀・敵・拠点）の地図。
 * 地下: 053 の掘る振り・破片・鉱石のきらめき・ベルトの流れ・ドリル・巻き上げ機。
 * 地上: 敵の歩き（補間）・壁を叩く突き出し・堀に落ちる・油壺が燃える火・武器の振り/雷/壺の爆発/香炉の輪・数字の合流・
 * 波の予告で空が暮れる・節目の帯は1本ずつ（同じ種類は ×n）・レベルアップの3枚のカード。
 */
import { TUNE, beltTicksOf, weaponStats } from '../core/game';
import { Planner, entryLoad, laneDrills, nextWaveIn, type Hint } from '../core/plan';
import { DX, DY, NAMES, T, type Card, type GameState } from '../core/types';
import { BannerQueue, Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, glowFrame, hereMarker, type LightSpot } from './juice';
import {
  drawBelt,
  drawCoreFort,
  drawDrill,
  drawEnemy,
  drawHeadframe,
  drawLegend,
  drawLiftCage,
  drawOilPot,
  drawOreChunk,
  drawPalisade,
  drawPassiveIcon,
  drawPlayer,
  drawSack,
  drawShadow,
  drawWeaponIcon,
  tileDirt,
  tileOre,
  tileRock,
  tileShaft,
  tileTunnel,
  type LegendItem,
} from './sprites';

export const S = 32;
const SKY = 3;
const HUD_H = 78;
const MAP_H = 26;
const LEG_H = 62;
export const GEM = ['#e3874a', '#bfe6ff', '#ffd23a'];
const GEM_NAME = ['銅', '銀', '金'];
const ROCK = { dirt: '#8a5a35', stone: '#7a7a7a', hard: '#4b4e5c' };
const BY_NAME: Record<string, string> = { whip: '鞭', wand: '杖', pot: '壺', aura: '香炉', oil: '油壺', fall: '落下' };

interface Fx {
  kind: 'swing' | 'bolt' | 'boom' | 'burn';
  x: number;
  y: number;
  x2: number;
  y2: number;
  r: number;
  side: number;
  evo: boolean;
  t0: number;
  dur: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  readonly W = 960;
  readonly H = 720;
  private interp = new Interp(200, 2.5);
  private eInterp = new Interp(450, 3);
  private itemInterp = new Interp(TUNE.beltTicks * 100, 1.5);
  private itemLv = 1;
  private entryTags: { y: number; load: number }[] = [];
  private camX = new SmoothValue(6, 600);
  private camY = new SmoothValue(6, 600);
  private particles = new Particles(900);
  private floaters = new Floaters();
  private shake = new Shake();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private fx: Fx[] = [];
  private swingUntil = 0;
  private lastDigNow = 0;
  private liftSpin = 0;
  private cageY = 1;
  private cageDir = 1;
  private hint: Hint = { text: '', x: -1, y: -1 };
  private hintTick = -99;
  private deny = { text: '', until: 0 };
  private coreHurt = 0;
  private wallBroke = 0;
  private revealAt = -1e9;
  private revealSpot = { x0: 0, x1: 0, y: 0 };
  private lunge = new Map<number, number>();
  private flash = new Map<number, number>();
  showHint = true;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = this.W;
    canvas.height = this.H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.interp = new Interp(200, 2.5);
    this.eInterp = new Interp(450, 3);
    this.itemInterp = new Interp(TUNE.beltTicks * 100, 1.5);
    this.itemLv = 1;
    this.camX = new SmoothValue(6, 600);
    this.camY = new SmoothValue(6, 600);
    this.particles = new Particles(900);
    this.floaters = new Floaters();
    this.banners.clear();
    this.fx = [];
    this.hintTick = -99;
  }

  private wx(x: number): number {
    return x * S;
  }
  private wy(y: number): number {
    return (y + SKY) * S;
  }

  /** 1 tick 進んだ後に呼ぶ: 出来事を粒子・数字・揺れに変える */
  consume(s: GameState): void {
    const now = performance.now();
    for (const e of s.events) {
      switch (e.k) {
        case 'chip': {
          const col = e.tile === T.DIRT ? ROCK.dirt : e.tile === T.STONE ? ROCK.stone : e.tile === T.HARD ? ROCK.hard : GEM[s.tier[e.y * s.W + e.x]];
          this.particles.emit(this.wx(e.x) + S / 2 - DX[s.player.face] * S * 0.4, this.wy(e.y) + S / 2 - DY[s.player.face] * S * 0.4, {
            count: 3,
            colors: [col, '#2a2a2a'],
            speed: [40, 120],
            life: [0.25, 0.5],
            size: [2, 4],
            gravity: 500,
          });
          this.swingUntil = now + 160;
          this.lastDigNow = now;
          break;
        }
        case 'dig': {
          const col = e.tile === T.DIRT ? ROCK.dirt : e.tile === T.STONE ? ROCK.stone : ROCK.hard;
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          this.particles.emit(cx, cy, { count: 14, colors: [col, '#3a2a1a', '#9a9a9a'], speed: [80, 220], life: [0.4, 0.8], size: [3, 6], gravity: 700, jitter: 10 });
          this.particles.emit(cx, cy, { count: 6, colors: ['rgba(160,140,120,0.6)'], speed: [10, 40], life: [0.6, 1.1], size: [8, 14], shape: 'smoke', gravity: -20 });
          this.shake.add(e.tile === T.HARD ? 0.28 : e.tile === T.STONE ? 0.16 : 0.08);
          if (e.y <= 2) this.floaters.addMerge(cx, cy - 10, '堀', '#9fd0ff', 13, 0.8);
          break;
        }
        case 'ore': {
          const gem = GEM[s.tier[e.y * s.W + e.x]] ?? GEM[0];
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          this.particles.emit(cx, cy, { count: e.by === 'hand' ? 6 : 3, colors: [gem, '#fff7c2'], speed: [40, 140], life: [0.3, 0.6], size: [2, 4], shape: 'spark' });
          break;
        }
        case 'deplete': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          this.particles.emit(cx, cy, { count: 16, colors: ['#ffd84a', '#fff7c2', '#777'], speed: [60, 200], life: [0.4, 0.9], size: [2, 5], gravity: 400, jitter: 8 });
          this.shake.add(e.pocketDone ? 0.35 : 0.1);
          break;
        }
        case 'deliver': {
          const cx = this.wx(s.shaftX) + S / 2;
          const cy = this.wy(s.player.y) + S / 2;
          this.floaters.add(cx + 14, cy - 10, `縦坑へ +${e.n}`, '#8cff9a', 16, 1.1);
          break;
        }
        case 'up': {
          const cx = this.wx(s.shaftX) + S / 2;
          const gy = this.wy(0);
          this.floaters.addMerge(cx + 40, gy - S * 2.6, `+¥${e.n}`, e.tier === 2 ? '#ffd84a' : e.tier === 1 ? '#cfeeff' : '#f0a070', 15 + e.tier * 2, 0.9, 60);
          this.particles.emit(cx, gy - S * 0.4, { count: 1 + e.tier, colors: [GEM[e.tier], '#fff1a8'], speed: [60, 140], angle: -Math.PI / 2, spread: 0.8, life: [0.4, 0.8], size: [3, 4], shape: 'circle', gravity: 500 });
          this.liftSpin += 0.9;
          break;
        }
        case 'place': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          if (e.kind === 'belt') {
            this.floaters.addMerge(cx, cy - 12, 'ベルト', '#f2c14e', 12, 0.8, 90);
          } else {
            const col = e.kind === 'wall' ? '#c8a878' : e.kind === 'jar' ? '#ffb347' : '#f0b429';
            this.particles.emit(cx, cy, { count: 12, colors: [col, '#a0a0a0'], speed: [60, 160], life: [0.3, 0.7], size: [2, 4], gravity: 300 });
            this.particles.emit(cx, cy, { count: 1, colors: [col], speed: [0, 0], life: [0.4, 0.4], size: [S, S], shape: 'ring' });
            const name = e.kind === 'wall' ? '壁' : e.kind === 'jar' ? '油壺' : 'ドリル';
            if (e.kind === 'wall') this.floaters.addMerge(cx, cy - 22, `壁 -¥${e.cost}`, '#e8d0a8', 14, 1, 120);
            else this.floaters.add(cx, cy - 16, `${name} -¥${e.cost}`, '#ffb36b', 15, 1.1);
            this.shake.add(0.12);
          }
          break;
        }
        case 'remove':
          this.floaters.add(this.wx(e.x) + S / 2, this.wy(e.y) - 4, `片付け +¥${e.refund}`, '#8cff9a', 15, 1.1);
          break;
        case 'pickup':
          this.floaters.add(this.wx(e.x) + S / 2, this.wy(e.y) - 2, `拾った +${e.n}`, '#8cff9a', 15, 1);
          break;
        case 'upgrade': {
          this.shake.add(0.3);
          const col = e.what === 'wall' ? '#d8c8a8' : e.what === 'oil' ? '#ffb347' : e.what === 'belt' ? '#f2c14e' : e.what === 'drill' ? '#ffd84a' : '#7fd6ff';
          if (e.what === 'wall') for (let x = 0; x < s.W; x++) if (s.wall[x] > 0) this.particles.emit(this.wx(x) + S / 2, this.wy(0), { count: 4, colors: [col, '#fff'], speed: [30, 90], life: [0.3, 0.7], size: [2, 3], shape: 'spark' });
          if (e.what === 'oil') for (const j of s.jars) this.particles.emit(this.wx(j.x) + S / 2, this.wy(j.y) + S / 2, { count: 6, colors: [col, '#fff'], speed: [30, 90], life: [0.3, 0.7], size: [2, 3], shape: 'spark' });
          if (e.what === 'belt' || e.what === 'drill')
            for (const m of s.machines) if ((e.what === 'belt') === (m.kind === 'belt')) this.particles.emit(this.wx(m.x) + S / 2, this.wy(m.y) + S / 2, { count: 3, colors: [col, '#fff'], speed: [30, 90], life: [0.3, 0.6], size: [2, 3], shape: 'spark' });
          break;
        }
        case 'deny':
          this.deny = { text: e.why, until: now + 1400 };
          break;
        case 'banner':
          // 同じ種類が続く物（強化・油壺・壁が破られた・鉱脈）だけ ×n で合流。予告や波の結果は文ごとに出す
          this.banners.push(e.text, e.color ?? '#fff', e.key && ['up', 'burn', 'broke', 'pocket'].includes(e.key) ? e.key : e.text, now, s.tick * 100);
          break;
        case 'hit': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.d) + S * 0.4;
          this.flash.set(e.id, now);
          // 数字は同じ所で合流（大波で字が重ならない）
          // v0.3.0: 近くの同じ出どころのダメージは足して1つの数に（大波で 12・13・12… が重ならない）
          this.floaters.addSum(cx, cy - 14, e.by, e.dmg, e.by === 'oil' ? '#ffb347' : '#ffffff', 12, 0.6, 60);
          break;
        }
        case 'kill': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.d) + S * 0.5;
          const big = e.kind === 'brute';
          this.particles.emit(cx, cy, { count: big ? 22 : 9, colors: e.by === 'oil' ? ['#ff7a2a', '#ffd84a', '#3a2a1a'] : ['#7ac05a', '#4a8a3a', '#e0f0c0'], speed: [60, big ? 260 : 180], life: [0.3, 0.8], size: [2, big ? 6 : 4], gravity: 500, jitter: 6 });
          this.floaters.addMerge(cx, cy - 26, '撃破', e.by === 'oil' ? '#ffb347' : '#b8ffb0', 13, 0.8, 90);
          if (big) this.shake.add(0.12);
          break;
        }
        case 'swing':
          this.fx.push({ kind: 'swing', x: e.x, y: s.player.y, x2: 0, y2: 0, r: e.r, side: e.side, evo: e.evo, t0: now, dur: 220 });
          this.swingUntil = now + 200;
          break;
        case 'bolt':
          this.fx.push({ kind: 'bolt', x: s.player.x, y: s.player.y, x2: e.tx, y2: e.td, r: 0, side: 0, evo: e.evo, t0: now, dur: 160 });
          break;
        case 'boom': {
          this.fx.push({ kind: 'boom', x: e.x, y: e.d, x2: 0, y2: 0, r: e.r, side: 0, evo: e.evo, t0: now, dur: 380 });
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.d) + S / 2;
          this.particles.emit(cx, cy, { count: e.evo ? 24 : 14, colors: e.evo ? ['#ff5a2a', '#ffd84a', '#fff'] : ['#9a7aff', '#d8c8ff', '#fff'], speed: [80, 240], life: [0.3, 0.7], size: [2, 5], gravity: 300 });
          this.shake.add(e.evo ? 0.14 : 0.07);
          break;
        }
        case 'burn': {
          this.fx.push({ kind: 'burn', x: e.x0, y: 0, x2: e.x1, y2: 0, r: 0, side: 0, evo: false, t0: now, dur: 1200 });
          for (let x = e.x0; x <= e.x1; x++)
            this.particles.emit(this.wx(x) + S / 2, this.wy(2), { count: 14, colors: ['#ff7a2a', '#ffd84a', '#ff3a1a'], speed: [60, 220], angle: -Math.PI / 2, spread: 0.8, life: [0.4, 1], size: [3, 7], gravity: -60 });
          this.shake.add(Math.min(0.5, 0.15 + e.n * 0.03));
          this.floaters.add(this.wx((e.x0 + e.x1) / 2) + S / 2, this.wy(0) - 20, `油壺が燃えた! ${e.n}体`, '#ffb347', 18, 1.3);
          break;
        }
        case 'fall':
          this.particles.emit(this.wx(e.x) + S / 2, this.wy(e.d) + S, { count: 6, colors: ['rgba(140,110,80,0.6)'], speed: [10, 50], life: [0.4, 0.8], size: [6, 10], shape: 'smoke', gravity: -10 });
          this.floaters.addMerge(this.wx(e.x) + S / 2, this.wy(0) - 4, '落ちた', '#9fd0ff', 12, 0.8, 100);
          break;
        case 'bash': {
          const cx = this.wx(e.x) + S / 2;
          this.particles.emit(cx, this.wy(0) + S * 0.3, { count: e.broke ? 24 : 3, colors: ['#9c6a35', '#c8a878', '#888'], speed: [40, e.broke ? 240 : 100], life: [0.3, 0.8], size: [2, e.broke ? 6 : 3], gravity: 600 });
          if (e.broke) {
            this.shake.add(0.35);
            this.wallBroke = now;
          }
          break;
        }
        case 'core':
          this.coreHurt = now;
          this.shake.add(0.06);
          this.floaters.addMerge(this.wx(s.shaftX) + S / 2, this.wy(0) - S * 1.6, `拠点 -${Math.round(e.dmg)}`, '#ff6a5a', 14, 0.8, 80);
          break;
        case 'levelup':
          this.particles.emit(this.wx(s.player.x) + S / 2, this.wy(s.player.y) + S / 2, { count: 30, colors: ['#8cf0ff', '#ffffff', '#ffd84a'], speed: [80, 260], life: [0.5, 1], size: [2, 5], shape: 'spark' });
          break;
        case 'wave':
          this.shake.add(0.4);
          break;
        case 'reveal': {
          // 主脈が見えた: 地鳴りの揺れと金の粒子
          this.revealAt = now;
          this.revealSpot = { x0: e.x0, x1: e.x1, y: e.y };
          this.shake.add(0.5);
          for (let x = e.x0; x <= e.x1; x++)
            this.particles.emit(this.wx(x) + S / 2, this.wy(e.y) + S, { count: 14, colors: ['#ffd23a', '#fff4b0', '#c89a2a'], speed: [40, 200], life: [0.6, 1.4], size: [2, 5], shape: 'spark', gravity: -40 });
          break;
        }
        case 'chest': {
          const px = this.wx(s.player.x) + S / 2;
          const py = this.wy(s.player.y);
          this.particles.emit(px, py, { count: 40, colors: ['#ffd84a', '#ff8af0', '#ffffff'], speed: [80, 300], life: [0.6, 1.2], size: [2, 6], shape: 'spark' });
          this.floaters.add(px, py - S, '宝箱!', '#ffd84a', 20, 1.4);
          break;
        }
      }
    }
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    this.particles.update(dt);
    this.floaters.update(dt);
    this.shake.update(dt);
    this.fx = this.fx.filter((f) => now - f.t0 < f.dur);
    if (s.tick - this.hintTick >= 5 || s.tick < this.hintTick) {
      this.hint = this.showHint && !s.over && !s.choices.length ? Planner.hintFor(s) : { text: '', x: -1, y: -1 };
      this.hintTick = s.tick;
    }
    ctx.fillStyle = '#0d0b0a';
    ctx.fillRect(0, 0, this.W, this.H);
    const p = s.player;
    const pp = this.interp.get('p', p.x, p.y, now);
    const top = HUD_H + MAP_H;
    const viewH = this.H - top - LEG_H;
    const worldW = s.W * S;
    const worldH = (s.H + SKY) * S;
    const camX = this.camX.update(Math.max(0, Math.min(worldW - this.W, this.wx(pp.x) + S / 2 - this.W / 2)), dt);
    const camY = this.camY.update(Math.max(0, Math.min(worldH - viewH, this.wy(pp.y) + S / 2 - viewH * 0.5)), dt);
    const sh = this.shake.offset(now, 8);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, this.W, viewH);
    ctx.clip();
    ctx.translate(sh.x, top + sh.y);
    this.drawWorld(s, camX, camY, viewH, pp, now);
    ctx.restore();
    this.drawMap(s, HUD_H, camX);
    this.drawHud(s, now);
    this.drawLegendBar(s);
    this.drawSurfaceInset(s, now, top);
    this.gameMs = s.tick * 100;
    this.drawBanner(now, top);
    if (s.choices.length && !s.over) this.drawCards(s, now);
    if (s.over) this.drawResult(s);
  }

  /** 夕暮れの濃さ（波の予告の1分前から暗くなり、波の間は夜） */
  private dusk(s: GameState): number {
    if (s.active >= 0) return 1;
    const nw = nextWaveIn(s);
    if (nw < 0) return 0.3;
    return clamp01(1 - nw / 600);
  }

  private drawWorld(s: GameState, camX: number, camY: number, viewH: number, pp: { x: number; y: number; walk: number; moving: boolean; face: number }, now: number): void {
    const ctx = this.ctx;
    const x0 = Math.max(0, Math.floor(camX / S) - 1);
    const x1 = Math.min(s.W - 1, Math.ceil((camX + this.W) / S) + 1);
    const y0 = Math.max(0, Math.floor(camY / S) - SKY);
    const y1 = Math.min(s.H - 1, Math.ceil((camY + viewH) / S) - SKY);
    const dusk = this.dusk(s);
    // 空（波が近いほど夕焼け→夜）
    const skyBottom = this.wy(1) - camY;
    if (skyBottom > 0) {
      const g = ctx.createLinearGradient(0, -camY, 0, skyBottom);
      const mix = (a: number[], b: number[], k: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
      g.addColorStop(0, mix([90, 166, 224], [20, 18, 48], dusk));
      g.addColorStop(1, mix([201, 230, 245], [200, 90, 60], dusk));
      ctx.fillStyle = g;
      ctx.fillRect(0, -camY, this.W, skyBottom + camY);
      ctx.fillStyle = dusk > 0.5 ? '#2a3a3a' : '#7fa38a';
      ctx.beginPath();
      ctx.moveTo(0, skyBottom);
      for (let x = 0; x <= this.W; x += 40) {
        const wxp = x + camX * 0.4;
        ctx.lineTo(x, skyBottom - S * 1.3 - Math.sin(wxp * 0.013) * S * 0.6 - Math.sin(wxp * 0.041) * S * 0.2);
      }
      ctx.lineTo(this.W, skyBottom);
      ctx.fill();
      if (dusk > 0.6) {
        // 月と星
        ctx.fillStyle = `rgba(255,250,220,${(dusk - 0.6) * 2})`;
        ctx.beginPath();
        ctx.arc(this.W * 0.82, -camY + S * 1.1, 14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // タイル
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * s.W + x;
        const t = s.tiles[i];
        const sx = this.wx(x) - camX;
        const sy = this.wy(y) - camY;
        if (t === T.AIR) continue;
        if (t === T.DIRT) tileDirt(ctx, sx, sy, S, x, y);
        else if (t === T.STONE) tileRock(ctx, sx, sy, S, x, y, ROCK.stone);
        else if (t === T.HARD) {
          tileRock(ctx, sx, sy, S, x, y, ROCK.hard);
          // v0.3.0: 主脈の前触れ—見える前から硬い岩のひびが金色に脈打つ（波を凌ぐほど強く）
          if (!s.motherShown && this.motherSet(s).has(i)) this.drawMotherCrack(sx, sy, x, y, s, now);
        } else if (t === T.ORE) {
          tileOre(ctx, sx, sy, S, x, y, GEM[s.tier[i]]);
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(sx + S - 14, sy + S - 11, 13, 10);
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(String(s.ore[i]), sx + S - 2, sy + S - 3);
          ctx.textAlign = 'left';
        } else if (t === T.SHAFT) tileShaft(ctx, sx, sy, S, y);
        else if (t === T.TUN) {
          const up = y > 1 && s.tiles[i - s.W] === T.TUN;
          const dn = y < s.H - 1 && s.tiles[i + s.W] === T.TUN;
          tileTunnel(ctx, sx, sy, S, x, y, up || dn, !up && x % 3 === 0);
          // 地上から掘った堀は泥の色を重ねる
          if (y <= 2 && s.tiles[x + s.W] !== T.DIRT) {
            ctx.fillStyle = 'rgba(60,40,20,0.35)';
            ctx.fillRect(sx, sy, S, S);
          }
        }
        if (i === s.player.digCell && s.player.digProg > 0 && t !== T.ORE) {
          const k = clamp01(s.player.digProg / Math.max(1, s.hp[i]));
          ctx.strokeStyle = `rgba(0,0,0,${0.4 + k * 0.5})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let c = 0; c < 1 + Math.floor(k * 5); c++) {
            const a = c * 2.1 + 0.5;
            ctx.moveTo(sx + S / 2, sy + S / 2);
            ctx.lineTo(sx + S / 2 + Math.cos(a) * S * 0.45 * k, sy + S / 2 + Math.sin(a) * S * 0.45 * k);
          }
          ctx.stroke();
          ctx.lineWidth = 1;
        }
      }
    // 草の縁
    const gy = this.wy(1) - camY;
    if (gy > -S && gy < viewH + S) {
      for (let x = x0; x <= x1; x++) {
        if (s.tiles[s.W + x] === T.TUN || s.tiles[s.W + x] === T.SHAFT) continue;
        ctx.fillStyle = dusk > 0.5 ? '#3a5a2a' : '#4f8a3a';
        ctx.fillRect(this.wx(x) - camX, gy - 3, S, 6);
        ctx.fillStyle = dusk > 0.5 ? '#4a7a3a' : '#6fb04a';
        for (let k = 0; k < 4; k++) ctx.fillRect(this.wx(x) - camX + k * 8 + 2, gy - 6, 2, 4);
      }
    }
    // 次の1つ
    if (this.hint.x >= 0 && !s.over) {
      const hx = this.wx(this.hint.x) - camX;
      const hy = this.wy(this.hint.y) - camY;
      glowFrame(ctx, hx + 1, hy + 1, S - 2, S - 2, '#7fd6ff', 0.5 + 0.5 * Math.sin(now / 260), true);
      const rt = this.hint.route;
      if (rt && rt.length > 1) {
        ctx.save();
        ctx.strokeStyle = this.hint.fresh ? 'rgba(170,255,120,0.9)' : 'rgba(127,214,255,0.75)';
        ctx.lineWidth = 3;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -now / 40;
        ctx.beginPath();
        rt.forEach((c, k) => {
          const cx = this.wx(c % s.W) - camX + S / 2;
          const cy = this.wy(Math.floor(c / s.W)) - camY + S / 2;
          if (k === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
        ctx.restore();
      }
    }
    this.drawMachines(s, camX, camY, viewH, now);
    // 拠点（砦＋櫓）
    const shx = this.wx(s.shaftX) + S / 2 - camX;
    const ground = this.wy(1) - camY;
    const lt = [TUNE.lift1, TUNE.lift2, TUNE.lift3, TUNE.lift4][s.lift.lv - 1];
    if (s.lift.queue > 0) {
      const sp = (S * 10) / lt;
      this.cageY += (this.cageDir * sp * (1 / 60)) / S;
      let deepest = 3;
      for (const m of s.machines) if (Math.abs(m.x - s.shaftX) <= 1) deepest = Math.max(deepest, m.y);
      if (this.cageY > deepest) this.cageDir = -1;
      if (this.cageY < 1.2) this.cageDir = 1;
    }
    drawLiftCage(ctx, this.wx(s.shaftX) - camX, this.wy(this.cageY) - camY, S, clamp01(s.lift.queue / 8), GEM[s.lift.qT[0] ?? 0]);
    if (ground > -S * 4 && ground < viewH + S * 4) {
      drawHeadframe(ctx, shx, ground - S * 1.1, S, this.liftSpin + (s.lift.queue > 0 ? now / 300 : 0), s.lift.lv);
      drawCoreFort(ctx, shx, ground, S, s.core / s.coreMax, now, clamp01(1 - (now - this.coreHurt) / 250));
      // 拠点の HP
      const k = s.core / s.coreMax;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(shx - 48, ground - S * 4.3, 96, 13);
      ctx.fillStyle = k > 0.5 ? '#8cff9a' : k > 0.25 ? '#ffd84a' : '#ff5a4a';
      ctx.fillRect(shx - 47, ground - S * 4.3 + 1, 94 * k, 11);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`拠点 ${Math.ceil(s.core)}/${s.coreMax}`, shx, ground - S * 4.3 + 10);
      const qk = s.lift.queue / s.lift.cap;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(shx - 40, ground - S * 3.8, 80, 11);
      ctx.fillStyle = qk >= 0.75 ? '#ff5a4a' : '#7fd6ff';
      ctx.fillRect(shx - 39, ground - S * 3.8 + 1, 78 * qk, 9);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText(`縦坑 ${s.lift.queue}/${s.lift.cap}`, shx, ground - S * 3.8 + 9);
      ctx.textAlign = 'left';
    }
    // 壁
    for (let x = x0; x <= x1; x++) {
      if (s.wall[x] <= 0) continue;
      drawPalisade(ctx, this.wx(x) - camX, this.wy(0) - camY, S, s.wallLv, s.wall[x] / s.wallMax, x, now);
    }
    // 油壺
    for (const j of s.jars) {
      const sx = this.wx(j.x) - camX;
      if (sx < -S || sx > this.W + S) continue;
      drawOilPot(ctx, sx, this.wy(j.y) - camY, S, j.cd > 0 ? 0.15 : 1, now);
      if (j.cd > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(sx + 4, this.wy(j.y) - camY + 2, S - 8, 4);
        ctx.fillStyle = '#ffb347';
        ctx.fillRect(sx + 4, this.wy(j.y) - camY + 2, (S - 8) * (1 - j.cd / TUNE.oilCd), 4);
      }
    }
    // 燃える堀（舌のような炎が堀の底から立ち、だんだん低くなる）
    for (const f of this.fx) {
      if (f.kind !== 'burn') continue;
      const k = clamp01((now - f.t0) / f.dur);
      const base = this.wy(1) - camY + S * 2;
      for (let x = f.x; x <= f.x2; x++) {
        const fx = this.wx(x) - camX;
        for (let q = 0; q < 3; q++) {
          const hgt = S * (1.2 + 0.9 * Math.abs(Math.sin(now / 70 + x * 1.7 + q * 2.1))) * (1 - k * 0.85);
          const cx = fx + S * (0.2 + q * 0.3);
          const g = ctx.createLinearGradient(0, base, 0, base - hgt);
          g.addColorStop(0, 'rgba(255,80,20,0.85)');
          g.addColorStop(0.55, 'rgba(255,190,60,0.7)');
          g.addColorStop(1, 'rgba(255,240,180,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(cx - S * 0.18, base);
          ctx.quadraticCurveTo(cx - S * 0.2, base - hgt * 0.5, cx + Math.sin(now / 90 + q) * 4, base - hgt);
          ctx.quadraticCurveTo(cx + S * 0.2, base - hgt * 0.5, cx + S * 0.18, base);
          ctx.fill();
        }
      }
    }
    // 敵
    const keep: number[] = [];
    for (const e of s.enemies) {
      keep.push(e.id);
      const ip = this.eInterp.get(e.id, e.x, e.d, now);
      const cx = this.wx(ip.x) + S / 2 - camX;
      if (cx < -S * 2 || cx > this.W + S * 2) continue;
      const foot = this.wy(ip.y) + S - camY;
      const big = e.kind === 'brute';
      const size = big ? S * 1.25 : S * 0.9;
      const fl = this.flash.get(e.id);
      const flash = fl ? clamp01(1 - (now - fl) / 140) : 0;
      const bashing = e.state === 'bash' || e.state === 'core';
      const lunge = bashing ? Math.max(0, Math.sin(now / (big ? 170 : 110) + e.id)) : 0;
      const climbing = e.state === 'climb';
      drawShadow(ctx, cx, foot - 1, size * 0.5);
      drawEnemy(ctx, cx, foot - size * 0.5 - (climbing ? Math.abs(Math.sin(now / 90)) * 4 : 0), size, big ? 'brute' : 'grunt', big ? '#8a5ab0' : '#6aa84f', e.dir, {
        bob: ip.moving ? ip.walk : (now / 700 + e.id * 0.13) % 1,
        flash,
        lunge,
        windup: big && bashing ? Math.max(0, -Math.sin(now / 170 + e.id)) : 0,
        squash: climbing ? 0.08 : 0,
      });
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(cx - size * 0.4, foot - size - 6, size * 0.8, 3);
        ctx.fillStyle = '#ff6a5a';
        ctx.fillRect(cx - size * 0.4, foot - size - 6, size * 0.8 * (e.hp / e.maxHp), 3);
      }
    }
    this.eInterp.keep(keep);
    for (const k of [...this.flash.keys()]) if (!keep.includes(k)) this.flash.delete(k);
    this.lunge.clear();
    // プレイヤー
    const p = s.player;
    const px = this.wx(pp.x) + S / 2 - camX;
    const foot = this.wy(pp.y) + S - camY;
    // 香炉の輪（地上で武器が届く時）
    const aura = p.weapons.find((w) => w.id === 'aura');
    if (aura && pp.y <= 3) {
      const r = weaponStats(aura, p.passives.might ?? 0).r * S;
      ctx.save();
      ctx.strokeStyle = aura.evo ? 'rgba(255,216,74,0.55)' : 'rgba(180,140,255,0.45)';
      ctx.fillStyle = aura.evo ? 'rgba(255,216,74,0.08)' : 'rgba(180,140,255,0.08)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(px, foot - S * 0.5, r + Math.sin(now / 200) * 3, S * 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    drawShadow(ctx, px, foot - 1, S * 0.5);
    const swing = now < this.swingUntil ? 1 - (this.swingUntil - now) / 200 : 0;
    const face = p.face === 1 ? 1 : p.face === 3 ? -1 : pp.face;
    drawPlayer(ctx, px, foot - S * 0.55, S * 1.05, { face, tool: p.y <= 1 && p.weapons.length ? 'sword' : 'pick', lamp: true, walk: pp.moving ? pp.walk : 0, swing, idle: now, squash: now - this.lastDigNow < 120 ? -0.05 : 0 });
    if (p.bag > 0) {
      drawSack(ctx, px - face * S * 0.42, foot - S * 0.55, S * 0.5, p.bag / p.bagCap);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.bag}`, px - face * S * 0.42, foot - S * 0.42);
      ctx.textAlign = 'left';
    }
    if (p.lay) {
      ctx.fillStyle = '#f2c14e';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.y === 0 ? '壁を並べる' : 'ベルトを敷く', px, foot - S * 1.45);
      ctx.textAlign = 'left';
    }
    hereMarker(ctx, px, foot, S, now);
    // 武器の演出
    for (const f of this.fx) {
      // consume（performance.now）と描画の時刻がずれても負にしない
      const k = clamp01((now - f.t0) / f.dur);
      if (f.kind === 'swing') {
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.strokeStyle = f.evo ? '#ffd84a' : '#ffffff';
        ctx.lineWidth = f.evo ? 6 : 4;
        ctx.beginPath();
        const cx = this.wx(f.x) + S / 2 - camX;
        const cy = this.wy(f.y) + S * 0.4 - camY;
        const a0 = f.side > 0 ? -Math.PI * 0.6 : Math.PI * 1.6;
        const a1 = f.side > 0 ? Math.PI * 0.35 : Math.PI * 0.65;
        ctx.arc(cx, cy, f.r * S * (0.6 + 0.4 * k), Math.min(a0, a1), Math.max(a0, a1));
        ctx.stroke();
        ctx.restore();
      } else if (f.kind === 'bolt') {
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.strokeStyle = f.evo ? '#bff4ff' : '#8cd0ff';
        ctx.lineWidth = f.evo ? 4 : 2.5;
        ctx.beginPath();
        const ax = this.wx(f.x) + S / 2 - camX;
        const ay = this.wy(f.y) - camY + S * 0.2;
        const bx = this.wx(f.x2) + S / 2 - camX;
        const by = this.wy(f.y2) - camY + S * 0.5;
        ctx.moveTo(ax, ay);
        for (let q = 1; q < 5; q++) ctx.lineTo(ax + ((bx - ax) * q) / 5 + Math.sin(f.t0 + q * 7) * 6, ay + ((by - ay) * q) / 5 + Math.cos(f.t0 + q * 5) * 6);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.restore();
      } else if (f.kind === 'boom') {
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.fillStyle = f.evo ? 'rgba(255,120,40,0.45)' : 'rgba(160,120,255,0.4)';
        ctx.beginPath();
        ctx.arc(this.wx(f.x) + S / 2 - camX, this.wy(f.y) + S / 2 - camY, f.r * S * (0.5 + 0.7 * k), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    // v2: 主脈が見えた所を4秒光らせる
    const rk = (now - this.revealAt) / 4000;
    if (rk >= 0 && rk < 1) {
      const { x0, x1, y } = this.revealSpot;
      ctx.save();
      ctx.globalAlpha = (1 - rk) * (0.6 + 0.4 * Math.sin(now / 90));
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffd84a';
      ctx.strokeRect(this.wx(x0) - camX - 3, this.wy(y) - camY - 3, (x1 - x0 + 1) * S + 6, 2 * S + 6);
      ctx.font = 'bold 16px sans-serif';
      ctx.fillStyle = '#ffd84a';
      ctx.fillText('主脈', this.wx(x0) - camX, this.wy(y) - camY - 8);
      ctx.restore();
    }
    this.particles.draw(ctx, camX, camY);
    // 暗がり: 地下の深さ・夕暮れと夜
    const depth = clamp01((pp.y - 1) / 9);
    const dark = Math.max(0.72 * depth, 0.5 * dusk);
    if (dark > 0.01) {
      const spots: LightSpot[] = [{ x: px, y: foot - S * 0.7, r: S * 4.2, flicker: 0.04 }];
      for (const m of s.machines) if (m.kind === 'drill') spots.push({ x: this.wx(m.x) + S / 2 - camX, y: this.wy(m.y) + S / 2 - camY, r: S * 2, power: 0.75, flicker: 0.08 });
      spots.push({ x: shx, y: ground - S, r: S * 4.5, power: 0.9, flicker: 0.05 });
      for (const j of s.jars) spots.push({ x: this.wx(j.x) + S / 2 - camX, y: this.wy(j.y) + S / 2 - camY, r: S * 1.6, power: 0.6, flicker: 0.1 });
      for (const f of this.fx) if (f.kind === 'burn') spots.push({ x: this.wx((f.x + f.x2) / 2) + S / 2 - camX, y: this.wy(1) - camY, r: S * 5, power: 1, flicker: 0.2 });
      if (depth > 0 && dusk < 0.3) spots.push({ x: this.W / 2, y: ground - S * 3, r: this.W, power: 1 });
      this.light.draw(ctx, 0, 0, this.W, viewH, dark, '#05040a', spots, now);
    }
    // v0.3.0: 節目の帯が出ている間は、帯の高さの数字を帯の下へ逃がす（world の座標＝画面の top からの高さ）
    this.floaters.avoid = now < this.bannerUntil ? { y0: 44 - 30, y1: 44 + 16 } : null;
    this.floaters.draw(ctx, camX, camY);
    if (now < this.deny.until) {
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#000';
      ctx.strokeText(this.deny.text, px, foot - S * 1.7);
      ctx.fillStyle = '#ff8a7a';
      ctx.fillText(this.deny.text, px, foot - S * 1.7);
      ctx.textAlign = 'left';
    }
  }

  private drawMachines(s: GameState, camX: number, camY: number, viewH: number, now: number): void {
    const ctx = this.ctx;
    const bt = beltTicksOf(s.beltLv);
    if (this.itemLv !== s.beltLv) {
      this.itemLv = s.beltLv;
      this.itemInterp = new Interp(bt * 100, 1.5);
    }
    const beltPh = now / (bt * 100 * 2);
    const vis = (sx: number, sy: number) => sx > -S * 2 && sx < this.W + S && sy > -S * 2 && sy < viewH + S;
    for (const m of s.machines) {
      if (m.kind !== 'belt') continue;
      const sx = this.wx(m.x) - camX;
      const sy = this.wy(m.y) - camY;
      if (!vis(sx, sy)) continue;
      drawBelt(ctx, sx, sy, S, m.dir, m.jam > 0 ? 0 : beltPh, m.jam >= 6 ? clamp01(0.5 + 0.5 * Math.sin(now / 120)) : 0);
    }
    const keepItems: number[] = [];
    for (const m of s.machines) {
      if (m.kind !== 'belt' || !m.item) continue;
      keepItems.push(m.item.id);
      const ip = this.itemInterp.get(m.item.id, m.x, m.y, now);
      const sx = this.wx(ip.x) - camX + S / 2;
      const sy = this.wy(ip.y) - camY + S / 2;
      if (!vis(sx, sy)) continue;
      const tr = m.item.tier ?? 0;
      if (tr === 2) {
        ctx.fillStyle = `rgba(255,215,80,${0.25 + 0.15 * Math.sin(now / 150 + m.item.id)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, S * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }
      drawOreChunk(ctx, sx, sy, S * (0.18 + tr * 0.03), GEM[tr]);
    }
    this.itemInterp.keep(keepItems);
    for (const m of s.machines) {
      if (m.kind !== 'drill') continue;
      const sx = this.wx(m.x) - camX;
      const sy = this.wy(m.y) - camY;
      if (!vis(sx, sy)) continue;
      let aim = Math.PI / 2;
      let bd = 1e9;
      let busy = false;
      for (let dy = -TUNE.drillR; dy <= TUNE.drillR; dy++)
        for (let dx = -TUNE.drillR; dx <= TUNE.drillR; dx++) {
          const x = m.x + dx;
          const y = m.y + dy;
          if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
          if (s.tiles[y * s.W + x] !== T.ORE) continue;
          const d = dx * dx + dy * dy;
          if (d < bd) {
            bd = d;
            aim = Math.atan2(dy, dx);
            busy = true;
          }
        }
      const full = m.buf >= TUNE.drillBuf;
      drawDrill(ctx, sx, sy, S, aim, now, busy && !full, m.buf / TUNE.drillBuf);
      if (!busy || full) {
        ctx.fillStyle = full ? '#ff6a5a' : '#ffb36b';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(full ? '満杯—出口が無い' : '掘り尽くした', sx + S / 2, sy - 2);
        ctx.textAlign = 'left';
      }
    }
    if (s.tick % 5 === 0 || !this.entryTags.length) this.entryTags = [...entryLoad(s).entries()].map(([c, load]) => ({ y: Math.floor(c / s.W), load }));
    const cap = laneDrills(s);
    for (const t of this.entryTags) {
      const ty = this.wy(t.y) - camY;
      const tx = this.wx(s.shaftX) - camX + S * 1.05;
      if (!vis(tx, ty)) continue;
      const over = t.load >= cap;
      ctx.fillStyle = over ? 'rgba(200,50,40,0.9)' : 'rgba(20,40,30,0.85)';
      ctx.beginPath();
      ctx.roundRect(tx, ty + S * 0.2, S * 1.8, S * 0.6, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`入口 ${t.load}/${cap}台`, tx + S * 0.9, ty + S * 0.62);
      ctx.textAlign = 'left';
    }
  }

  /** 上の細い帯: 地上の全体（壁・堀・油壺・敵・拠点・自分・今の画面の範囲） */
  private drawMap(s: GameState, y: number, camX: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#101418';
    ctx.fillRect(0, y, this.W, MAP_H);
    const cw = (this.W - 120) / s.W;
    const ox = 60;
    const gy = y + MAP_H - 8;
    ctx.fillStyle = '#3a5a2a';
    ctx.fillRect(ox, gy, cw * s.W, 3);
    for (let x = 0; x < s.W; x++) {
      let f = 0;
      for (let yy = 1; yy < 7; yy++) {
        const t = s.tiles[yy * s.W + x];
        if (t === T.TUN || t === T.SHAFT) f++;
        else break;
      }
      if (f > 0 && Math.abs(x - s.shaftX) > 1) {
        ctx.fillStyle = '#2a4a6a';
        ctx.fillRect(ox + x * cw, gy, cw, 3 + f * 2);
      }
      if (s.wall[x] > 0) {
        ctx.fillStyle = s.wall[x] / s.wallMax > 0.5 ? '#c8a878' : '#ff8a5a';
        ctx.fillRect(ox + x * cw + 1, gy - 9, cw - 2, 9);
      }
    }
    for (const j of s.jars) {
      ctx.fillStyle = j.cd > 0 ? '#7a5a3a' : '#ffb347';
      ctx.fillRect(ox + j.x * cw + cw / 2 - 2, gy + 3, 4, 4);
    }
    ctx.fillStyle = '#e0453a';
    ctx.fillRect(ox + (s.shaftX - 1) * cw, gy - 12, cw * 3, 12);
    const cnt = new Map<number, number>();
    for (const e of s.enemies) cnt.set(e.x, (cnt.get(e.x) ?? 0) + 1);
    for (const [x, n] of cnt) {
      ctx.fillStyle = '#7ad05a';
      const h = Math.min(14, 2 + n * 1.5);
      ctx.fillRect(ox + x * cw + 1, gy - h, cw - 2, h);
    }
    ctx.fillStyle = '#ffd84a';
    ctx.beginPath();
    const px = ox + (s.player.x + 0.5) * cw;
    ctx.moveTo(px, y + 2);
    ctx.lineTo(px - 4, y + 8);
    ctx.lineTo(px + 4, y + 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeRect(ox + (camX / S) * cw, y + 1, (this.W / S) * cw, MAP_H - 2);
    ctx.font = 'bold 11px sans-serif';
    const ws = Math.round(s.westShare * 100);
    ctx.fillStyle = '#ffb86a';
    ctx.fillText(`西 ${ws}%`, 6, y + 17);
    ctx.textAlign = 'right';
    ctx.fillText(`東 ${100 - ws}%`, this.W - 6, y + 17);
    ctx.textAlign = 'left';
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#15120f';
    ctx.fillRect(0, 0, this.W, HUD_H);
    // 波の予告
    const nw = nextWaveIn(s);
    ctx.font = 'bold 19px sans-serif';
    let wt: string;
    let wc = '#ffffff';
    if (s.active >= 0) {
      const w = s.waves[s.active];
      wt = `${w.name}の最中 — 残り ${w.walkers + w.brutes - s.spawned + s.enemies.length}体`;
      wc = Math.floor(now / 300) % 2 ? '#ff6a5a' : '#ffd0c8';
    } else if (nw >= 0) {
      const w = s.waves[s.waveIdx];
      const sec = Math.ceil(nw / 10);
      wt = `${w.name}まで ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} — ${w.walkers + w.brutes}体`;
      wc = nw <= 300 ? '#ff9a5a' : nw <= 600 ? '#ffd08a' : '#ffffff';
    } else wt = '夜明け';
    ctx.fillStyle = wc;
    ctx.fillText(wt, 12, 25);
    // 拠点
    const bx = 360;
    const k = s.core / s.coreMax;
    ctx.fillStyle = '#2a241e';
    ctx.fillRect(bx, 9, 170, 20);
    ctx.fillStyle = k > 0.5 ? '#5ac85a' : k > 0.25 ? '#e0b030' : '#e04a3a';
    ctx.fillRect(bx, 9, 170 * k, 20);
    ctx.strokeStyle = '#8a7a66';
    ctx.strokeRect(bx + 0.5, 9.5, 169, 19);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`拠点 ${Math.ceil(s.core)}/${s.coreMax}`, bx + 8, 24);
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(`¥${s.money}`, bx + 182, 27);
    // レベルと経験
    const p = s.player;
    const lx = 640;
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#8cf0ff';
    ctx.fillText(`Lv${p.lv}`, lx, 24);
    ctx.fillStyle = '#2a2f36';
    ctx.fillRect(lx + 42, 13, 90, 10);
    ctx.fillStyle = '#8cf0ff';
    ctx.fillRect(lx + 42, 13, (90 * p.xp) / p.next, 10);
    let ix = lx + 140;
    for (const w of p.weapons) {
      drawWeaponIcon(ctx, ix, 5, 26, w.id, w.evo);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText(w.evo ? 'E' : `${w.lv}`, ix + 19, 30);
      ix += 29;
    }
    for (const [id, lv] of Object.entries(p.passives)) {
      if (ix > this.W - 20) break;
      drawPassiveIcon(ctx, ix, 9, 20, id);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText(`${lv}`, ix + 14, 30);
      ix += 22;
    }
    // 流れの帯と守りの値段
    const y2 = 58;
    ctx.font = 'bold 12px sans-serif';
    const parts: [string, boolean][] = [
      [s.machines.some((m) => m.kind === 'drill') ? `ドリル ${s.rates.drill}${s.bladeCost > 0 ? ` O¥${s.bladeCost}` : ''}` : '手掘りだけ', s.bottleneck === 'drill' || s.bottleneck === 'hand'],
      [`ベルト ${s.rates.lane}×${s.rates.entries}${s.beltCost > 0 ? ` I¥${s.beltCost}` : ''}`, s.bottleneck === 'belt'],
      [`巻き上げ ${s.rates.lift}${s.liftCost > 0 ? ` U¥${s.liftCost}` : ''}`, s.bottleneck === 'lift'],
    ];
    let x = 12;
    for (let i = 0; i < parts.length; i++) {
      const [label0, hot] = parts[i];
      const label = hot ? `${label0} ←詰まり` : label0;
      const w = ctx.measureText(label).width + 14;
      ctx.fillStyle = hot ? 'rgba(255,80,60,0.85)' : '#2c3640';
      ctx.beginPath();
      ctx.roundRect(x, y2 - 14, w, 20, 5);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 7, y2 + 1);
      x += w + 3;
      if (i < parts.length - 1) {
        ctx.fillStyle = '#8a7a66';
        ctx.fillText('→', x, y2 + 1);
        x += 15;
      }
    }
    ctx.fillStyle = '#9fd0ff';
    ctx.fillText(`＝${s.rates.inflow}/分`, x + 2, y2 + 1);
    // 守り
    ctx.fillStyle = '#e8d0a8';
    ctx.textAlign = 'right';
    const def = `壁 ¥${TUNE.wallCost}（Lv${s.wallLv}${s.wallUpCost > 0 ? ` K¥${s.wallUpCost}` : ''}）・油壺 ¥${TUNE.jarCost}（油 Lv${s.oilLv}${s.oilUpCost > 0 ? ` L¥${s.oilUpCost}` : ''}・1回 ¥${TUNE.oilFuel}）`;
    ctx.fillText(def, this.W - 10, y2 + 1);
    ctx.textAlign = 'left';
    if (this.hint.text) {
      const hy = this.H - LEG_H - 26;
      ctx.font = 'bold 14px sans-serif';
      const t = `次の1つ: ${this.hint.text}`;
      const tw = ctx.measureText(t).width;
      ctx.fillStyle = 'rgba(8,14,22,0.78)';
      ctx.fillRect(this.W / 2 - tw / 2 - 12, hy, tw + 24, 22);
      ctx.fillStyle = '#7fd6ff';
      ctx.textAlign = 'center';
      ctx.fillText(t, this.W / 2, hy + 16);
      ctx.textAlign = 'left';
    }
  }

  private drawLegendBar(s: GameState): void {
    const ctx = this.ctx;
    const y = this.H - LEG_H;
    ctx.fillStyle = '#15120f';
    ctx.fillRect(0, y, this.W, LEG_H);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s2) => drawPlayer(c, x + s2 / 2, yy + s2 / 2, s2, { tool: 'pick', lamp: true }) },
      { label: '歩く者', draw: (c, x, yy, s2) => drawEnemy(c, x + s2 / 2, yy + s2 / 2, s2, 'grunt', '#6aa84f', -1) },
      { label: '重い者', draw: (c, x, yy, s2) => drawEnemy(c, x + s2 / 2, yy + s2 / 2, s2, 'brute', '#8a5ab0', -1) },
      { label: '壁', draw: (c, x, yy, s2) => drawPalisade(c, x, yy + s2 * 0.2, s2 * 0.8, s.wallLv, 1, 0) },
      { label: '油壺', draw: (c, x, yy, s2) => drawOilPot(c, x, yy, s2, 1, 0) },
      { label: '土', draw: (c, x, yy, s2) => tileDirt(c, x, yy, s2, 1, 1) },
      { label: '石', draw: (c, x, yy, s2) => tileRock(c, x, yy, s2, 1, 1, ROCK.stone) },
      ...GEM.map((gm, i): LegendItem => ({ label: `${GEM_NAME[i]}`, draw: (c, x, yy, s2) => tileOre(c, x, yy, s2, i, 3, gm) })),
      { label: 'ドリル', draw: (c, x, yy, s2) => drawDrill(c, x, yy, s2, 0, 0, true) },
      { label: 'ベルト', draw: (c, x, yy, s2) => drawBelt(c, x, yy, s2, 1, 0) },
      { label: '縦坑', draw: (c, x, yy, s2) => tileShaft(c, x, yy, s2, 0) },
    ];
    drawLegend(ctx, 10, y + 6, 22, items, this.W - 20);
    ctx.fillStyle = '#b8ab98';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('運び上げた鉱石＝¥（銅1・銀2・金3）。敵は「歩く＋壁÷力＋堀を登る」が安い側から来る', this.W - 10, this.H - 10);
    ctx.textAlign = 'left';
  }

  /** 節目の帯（1本ずつ、同じ種類は ×n） */
  /** v2: 地下にいる間の「地上の小窓」（波の最中・敵がいる時）。拠点の周り21列を小さく描く */
  private drawSurfaceInset(s: GameState, now: number, top: number): void {
    if (s.over || s.player.y < 3 || (s.active < 0 && !s.enemies.length)) return;
    const ctx = this.ctx;
    const c = 18;
    const half = 10;
    const cols = half * 2 + 1;
    const w = cols * c;
    const h = c * 5.2;
    const x0 = this.W - w - 10;
    const y0 = top + 66;
    this.insetRect = { x: x0 - 4, y: y0 - 4, w: w + 8, h: h + 8, until: now + 200 };
    const hurt = Math.max(clamp01(1 - (now - this.coreHurt) / 600), clamp01(1 - (now - this.wallBroke) / 900));
    ctx.save();
    ctx.fillStyle = 'rgba(8,10,20,0.88)';
    ctx.fillRect(x0 - 4, y0 - 4, w + 8, h + 8);
    ctx.beginPath();
    ctx.rect(x0, y0, w, h);
    ctx.clip();
    const sky = ctx.createLinearGradient(0, y0, 0, y0 + c * 2.6);
    sky.addColorStop(0, '#141a3a');
    sky.addColorStop(1, '#3a2a40');
    ctx.fillStyle = sky;
    ctx.fillRect(x0, y0, w, h);
    const gx = (x: number) => x0 + (x - (s.shaftX - half)) * c;
    const ground = y0 + c * 2.6;
    ctx.fillStyle = '#5a3d24';
    ctx.fillRect(x0, ground, w, h - (ground - y0));
    ctx.fillStyle = '#3a5a2a';
    ctx.fillRect(x0, ground, w, 3);
    for (let x = s.shaftX - half; x <= s.shaftX + half; x++) {
      if (x < 0 || x >= s.W) continue;
      let f = 0;
      if (Math.abs(x - s.shaftX) > 1)
        for (let yy = 1; yy < 7; yy++) {
          const t = s.tiles[yy * s.W + x];
          if (t === T.TUN || t === T.AIR) f++;
          else break;
        }
      if (f > 0) {
        ctx.fillStyle = '#1a1410';
        ctx.fillRect(gx(x), ground, c, Math.min(f, 2.4) * c);
      }
      if (s.wall[x] > 0) drawPalisade(ctx, gx(x), ground - c, c, s.wallLv, s.wall[x] / s.wallMax, x, now);
    }
    for (const j of s.jars) if (Math.abs(j.x - s.shaftX) <= half) drawOilPot(ctx, gx(j.x), ground + (Math.min(j.y, 2.4) - 1) * c, c, j.cd > 0 ? 0.15 : 1, now);
    drawCoreFort(ctx, gx(s.shaftX) + c / 2, ground, c, s.core / s.coreMax, now, clamp01(1 - (now - this.coreHurt) / 250));
    let offW = 0;
    let offE = 0;
    for (const e of s.enemies) {
      if (e.x < s.shaftX - half) {
        offW++;
        continue;
      }
      if (e.x > s.shaftX + half) {
        offE++;
        continue;
      }
      const big = e.kind === 'brute';
      const size = big ? c * 1.25 : c * 0.95;
      const foot = ground + Math.min(e.d, 2.4) * c;
      drawEnemy(ctx, gx(e.x) + c / 2, foot - size * 0.5, size, big ? 'brute' : 'grunt', big ? '#8a5ab0' : '#6aa84f', e.dir, { bob: (now / 500 + e.id * 0.13) % 1, flash: e.hit > 0 ? 0.6 : 0 });
    }
    ctx.restore();
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.textAlign = 'left';
    const west = s.enemies.filter((e) => e.x < s.shaftX).length;
    ctx.fillText(`地上 西${west}・東${s.enemies.length - west}体  拠点 ${Math.round((s.core / s.coreMax) * 100)}%`, x0 + 4, y0 + 13);
    // v0.3.0: 押すと地上へ戻る（G）
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.textAlign = 'right';
    ctx.fillText('押す/G で地上へ ▲', x0 + w - 4, y0 + h - 5);
    ctx.textAlign = 'left';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#ffb86a';
    ctx.fillStyle = '#ffb86a';
    if (offW) ctx.fillText(`◀${offW}`, x0 + 4, y0 + 28);
    ctx.textAlign = 'right';
    if (offE) ctx.fillText(`${offE}▶`, x0 + w - 4, y0 + 28);
    ctx.textAlign = 'left';
    ctx.lineWidth = 2 + hurt * 3;
    ctx.strokeStyle = hurt > 0 ? `rgba(255,${Math.round(90 - hurt * 60)},70,${0.6 + hurt * 0.4})` : 'rgba(255,255,255,0.35)';
    ctx.strokeRect(x0 - 4, y0 - 4, w + 8, h + 8);
  }

  private gameMs = 0;
  /** v0.3.0: 地上の小窓の場所（押すと地上へ戻る）。描いた直後だけ有効 */
  insetRect = { x: 0, y: 0, w: 0, h: 0, until: 0 };
  /** キャンバスの座標が小窓の中か */
  hitInset(cx: number, cy: number): boolean {
    const r = this.insetRect;
    return performance.now() < r.until && cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
  }
  private motherCache: { ref: number[] | null; set: Set<number> } = { ref: null, set: new Set() };
  private motherSet(s: GameState): Set<number> {
    if (this.motherCache.ref !== s.mother) this.motherCache = { ref: s.mother, set: new Set(s.mother) };
    return this.motherCache.set;
  }
  /** 主脈の前触れ: 硬い岩のひびから金の光が漏れる。第1波の後・第2波の最中ほど強い */
  private drawMotherCrack(sx: number, sy: number, x: number, y: number, s: GameState, now: number): void {
    const ctx = this.ctx;
    const stage = s.waveIdx >= 2 ? 1 : s.waveIdx >= 1 ? 0.6 : 0.3;
    const pulse = 0.5 + 0.5 * Math.sin(now / 420 + x * 0.7);
    const a = stage * (0.35 + 0.45 * pulse);
    ctx.save();
    ctx.strokeStyle = `rgba(255,216,74,${a.toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = '#ffd84a';
    ctx.shadowBlur = 6 * stage;
    ctx.beginPath();
    const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
    const j = (k: number) => ((h >> k) & 7) / 7;
    ctx.moveTo(sx + S * 0.15, sy + S * (0.3 + 0.4 * j(0)));
    ctx.lineTo(sx + S * (0.35 + 0.2 * j(3)), sy + S * (0.35 + 0.3 * j(6)));
    ctx.lineTo(sx + S * 0.55, sy + S * (0.55 + 0.3 * j(9)));
    ctx.lineTo(sx + S * 0.85, sy + S * (0.4 + 0.4 * j(12)));
    ctx.moveTo(sx + S * (0.35 + 0.2 * j(3)), sy + S * (0.35 + 0.3 * j(6)));
    ctx.lineTo(sx + S * (0.3 + 0.3 * j(15)), sy + S * 0.1);
    ctx.stroke();
    ctx.restore();
  }
  /** 帯が出ている（前のフレームで描いた）間 */
  private bannerUntil = 0;

  private drawBanner(now: number, top: number): void {
    const ctx = this.ctx;
    const cur = this.banners.get(now, 2200, 6000, this.gameMs);
    if (!cur) return;
    this.bannerUntil = now + 120;
    const { b, k } = cur;
    const pop = k < 0.12 ? easeOutBack(k / 0.12) : 1;
    const a = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
    const text = b.n > 1 ? `${b.text} ×${b.n}` : b.text;
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    ctx.translate(this.W / 2, top + 44);
    ctx.scale(pop, pop);
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(text).width + 40;
    ctx.fillStyle = 'rgba(10,8,6,0.78)';
    ctx.fillRect(-w / 2, -26, w, 38);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000';
    ctx.strokeText(text, 0, 3);
    ctx.fillStyle = b.color;
    ctx.fillText(text, 0, 3);
    ctx.restore();
  }

  /** レベルアップの3枚（時間が止まる） */
  private drawCards(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, HUD_H, this.W, this.H - HUD_H - LEG_H);
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8cf0ff';
    ctx.fillText(s.player.weapons.length ? `レベルアップ! Lv${s.player.lv}（1・2・3 で選ぶ。時間は止まっている）` : '最初の武器を選ぶ（1・2・3）', this.W / 2, HUD_H + 70);
    const cw = 250;
    const gap = 24;
    const x0 = this.W / 2 - (cw * 3 + gap * 2) / 2;
    const y0 = HUD_H + 100;
    s.choices.forEach((c: Card, i) => {
      const x = x0 + i * (cw + gap);
      const pop = 0.96 + 0.04 * Math.sin(now / 300 + i);
      ctx.save();
      ctx.translate(x, y0);
      ctx.scale(pop, pop);
      ctx.fillStyle = c.kind === 'evo' ? '#4a2a10' : '#1c2430';
      ctx.strokeStyle = c.kind === 'evo' ? '#ffd84a' : c.kind === 'passive' ? '#a090d0' : '#7fd6ff';
      ctx.lineWidth = c.kind === 'evo' ? 4 : 2;
      ctx.beginPath();
      ctx.roundRect(0, 0, cw, 200, 10);
      ctx.fill();
      ctx.stroke();
      if (c.kind === 'weapon' || c.kind === 'evo') drawWeaponIcon(ctx, cw / 2 - 28, 18, 56, c.id, c.kind === 'evo');
      else drawPassiveIcon(ctx, cw / 2 - 28, 18, 56, c.kind === 'heal' ? 'heart' : c.id);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText(`${i + 1}. ${c.text}`, cw / 2, 104);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#cfd8e0';
      const desc = cardDesc(c);
      desc.forEach((l, k) => ctx.fillText(l, cw / 2, 128 + k * 17));
      ctx.restore();
    });
    ctx.textAlign = 'left';
  }

  private drawResult(s: GameState): void {
    const ctx = this.ctx;
    const m = s.metrics;
    ctx.fillStyle = 'rgba(0,0,0,0.78)';
    ctx.fillRect(130, 170, 700, 380);
    ctx.strokeStyle = s.won ? '#ffd84a' : '#ff6a5a';
    ctx.lineWidth = 3;
    ctx.strokeRect(130, 170, 700, 380);
    ctx.lineWidth = 1;
    ctx.textAlign = 'center';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillStyle = s.won ? '#ffd84a' : '#ff8a7a';
    ctx.fillText(s.won ? `大波を凌いだ! 拠点 ${Math.round((s.core / s.coreMax) * 100)}%` : `拠点が落ちた（${m.waves[m.waves.length - 1]?.name ?? ''}）`, 480, 214);
    ctx.font = '15px sans-serif';
    ctx.fillStyle = '#eee';
    const lines = m.waves.map((w) => {
      const by = Object.entries(w.by)
        .sort((a, b) => b[1] - a[1])
        .map(([k2, v]) => `${BY_NAME[k2] ?? k2} ${v}`)
        .join('・');
      return `${w.name}: 撃破 ${w.kills}（${by || '—'}）／西から ${w.spawned ? Math.round((w.west / w.spawned) * 100) : 0}%・堀に落ちた ${w.fell}・拠点 -${Math.round(w.coreLost)}`;
    });
    const tot = Math.max(1, m.handMined + m.drillMined);
    lines.push(
      `運び上げ ¥${s.lift.delivered}（銅 ${m.upByTier[0]}・銀 ${m.upByTier[1]}・金 ${m.upByTier[2]}）／手で掘った ${Math.round((m.handMined / tot) * 100)}%・最初のドリル ${m.firstDrillTick < 0 ? '—' : (m.firstDrillTick / 10).toFixed(0) + '秒'}`,
      `ドリル最大 ${m.maxDrills} 台・巻き上げ Lv${s.lift.lv}・壁 ${m.wallsPlaced} 枚（Lv${s.wallLv}）・油壺 ${m.jarsPlaced}（油 Lv${s.oilLv}）`,
      `Lv${s.player.lv}: ${s.player.weapons.map((w) => (w.evo ? NAMES[w.id + 'E'] : `${NAMES[w.id]}${w.lv}`) + ` ${w.kills}体`).join('・')}`,
      'R でもう一度（別の土地）',
    );
    lines.forEach((l, i) => ctx.fillText(l, 480, 250 + i * 32));
    ctx.textAlign = 'left';
  }
}

/** カードの説明（何に効くか・何と組むと進化するか） */
export function cardDesc(c: Card): string[] {
  const pair: Record<string, string> = { whip: '腕力', wand: '鉱夫', pot: '油職人', aura: '石工', might: '鞭', miner: '杖', oil: '壺', mason: '香炉' };
  switch (c.id) {
    case 'whip':
      return ['向いた側を薙ぎ払う（左右交互）', `Lv5＋${pair.whip}で進化: 大鎌（両側）`];
    case 'wand':
      return ['近い敵へ雷（数が増える）', `Lv5＋${pair.wand}で進化: 雷の杖`];
    case 'pot':
      return ['一番多い所へ投げて範囲で溶かす', `Lv5＋${pair.pot}で進化: 火炎壺`];
    case 'aura':
      return ['まわりを焼き続ける輪', `Lv5＋${pair.aura}で進化: 城の香炉（壁を直す）`];
    case 'might':
      return ['武器のダメージ +20%', `${pair.might}の進化に要る`];
    case 'mason':
      return ['壁の HP +30%（今ある壁も）', `${pair.mason}の進化に要る`];
    case 'miner':
      return ['全部のドリルが 12% 速く掘る', `${pair.miner}の進化に要る`];
    case 'oil':
      return ['油壺のダメージ +40%', 'Lv2 から堀に2体で燃える', `${pair.oil}の進化に要る`];
    case 'heal':
      return ['拠点を最大の25%直す'];
    default:
      return [];
  }
}
