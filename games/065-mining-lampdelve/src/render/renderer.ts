/**
 * 065-mining-lampdelve の描画。core の state を読むだけ（core は触らない）。
 * 横から見た暗い洞窟の断面。描画は requestAnimationFrame（main.ts の startLoop）、ロジックは 10tps。
 * 照明・受け皿・照明弾の光の輪だけが明るい（Light の幕）。照らされた範囲の縁を点線で囲み、虫の目は闇の中でも光る。
 * 出来事（state.events）を拾って、破片・きらめき・数字・揺れ・帯にする。
 */
import { T, type GameState, type GameEvent } from '../core/types';
import { TUNE, HAZ, HAZ_NAME, bagCount, bagValue, howlForecast, idx, multOf, leftOf, noiseOf, swarmSize, dijkstra, bugEnter, DIRS } from '../core/game';
import {
  drawPlayer,
  drawDrill,
  drawDropship,
  drawLegend,
  drawShadow,
  drawCracks,
  tileDirt,
  tileRock,
  tileOre,
  tileTunnel,
  drawCrystal,
  drawCaveLamp,
  tileHowl,
  tileFill,
  tileNestHole,
  drawFlareStick,
  drawGuideArrow,
  tileAmber,
  drawCaveBug,
  type LegendItem,
} from './sprites';
import { Interp, Particles, Floaters, Shake, Flash, Light, BannerQueue, clamp01, easeOutBack } from './juice';

export const TS = 32;
const tm = (k: number) => `${Math.floor(k / 600)}:${String(Math.floor(k / 10) % 60).padStart(2, '0')}`;
const HUD = 76;
const LEG = 62;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(190, 2.5);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private swingT = -1e9;
  private hurtT = -1e9;
  private lastTick = -1;
  /** 観戦の早送り倍率 */
  speed = 1;
  readonly W: number;
  readonly H: number;

  constructor(public canvas: HTMLCanvasElement) {
    this.W = TUNE.W * TS;
    this.H = HUD + TUNE.H * TS + LEG;
    canvas.width = this.W;
    canvas.height = this.H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.banners.clear();
    this.parts.clear();
    this.floats.clear();
    this.lastTick = -1;
  }

  /** 虫がどこに脚を付けるか: 下が詰まっていれば床、上なら天井、横なら壁 */
  private clingOf(s: GameState, x: number, y: number): 'floor' | 'ceil' | 'left' | 'right' {
    const solid = (xx: number, yy: number) => xx < 0 || yy < 0 || xx >= s.W || yy >= s.H || s.grid[yy * s.W + xx] !== T.AIR;
    if (solid(x, y + 1)) return 'floor';
    if (solid(x - 1, y)) return 'left';
    if (solid(x + 1, y)) return 'right';
    if (solid(x, y - 1)) return 'ceil';
    return 'floor';
  }

  /** 巣穴から自分までの虫の道（虫と同じ重みで最短）。block を塞いだとしたら、も引ける */
  bugPath(s: GameState, nest: number, block = -1): number[] {
    const n = s.nests[nest];
    const dist = dijkstra(s.W, s.H, idx(s.player.x, s.player.y), (i) => (i === block ? bugEnter(T.FILL, !!s.lit[i]) : bugEnter(s.grid[i], !!s.lit[i])));
    const path: number[] = [];
    let c = idx(n.x, n.y);
    const goal = idx(s.player.x, s.player.y);
    for (let k = 0; k < 400 && c !== goal; k++) {
      path.push(c);
      const cx = c % s.W;
      const cy = (c / s.W) | 0;
      let best = -1;
      let bd = Infinity;
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
        const ni = ny * s.W + nx;
        const v = dist[ni] + (ni === block ? bugEnter(T.FILL, !!s.lit[ni]) : bugEnter(s.grid[ni], !!s.lit[ni]));
        if (v < bd) ((bd = v), (best = ni));
      }
      if (best < 0 || !Number.isFinite(bd)) break;
      c = best;
    }
    path.push(goal);
    return path;
  }

  private pathCache = { key: '', path: [] as number[], alt: [] as number[], block: -1 };

  /** 画面の座標 → マス */
  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: Math.floor(px / TS), y: Math.floor((py - HUD) / TS) };
  }

  // ─────────────── 出来事を拾う ───────────────

  consume(s: GameState, evs: GameEvent[] = s.events): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    const X = (x: number) => x * TS + TS / 2;
    const Y = (y: number) => y * TS + TS / 2;
    const nestName = (i: number) => (['左の壁', '右の壁', '底'][i] ?? '巣穴');
    for (const e of evs) {
      const x = X(e.x);
      const y = Y(e.y);
      switch (e.kind) {
        case 'hit': {
          this.swingT = now;
          if (e.v === -1) {
            this.parts.emit(x, y, { count: 6, colors: ['#9ef', '#fff'], speed: [40, 120], life: [0.2, 0.4], size: [2, 3], shape: 'spark' });
            this.floats.addMerge(x, y - 8, e.s === 'hard' ? '硬すぎる！掘り機で' : '岩盤', '#9ef', 12, 0.8);
          } else {
            const c = e.v === T.ROCK ? '#8a8a8a' : e.v === T.GOLD ? '#ffd34a' : e.v === T.HOWL ? '#e0408f' : '#a07a4c';
            this.parts.emit(x, y, { count: 5, colors: [c, '#ddd'], speed: [40, 120], life: [0.25, 0.5], size: [2, 4], gravity: 300, drag: 2 });
            this.flash.hit(`t${e.x},${e.y}`, now, 110);
            this.shake.add(0.03);
          }
          break;
        }
        case 'break': {
          this.swingT = now;
          const c = e.v === T.ROCK ? '#8a8a8a' : e.v === T.FILL ? '#7a5a36' : '#a07a4c';
          this.parts.emit(x, y, { count: 12, colors: [c, '#6b5a48', '#444'], speed: [60, 200], life: [0.4, 0.9], size: [3, 6], gravity: 500, drag: 1.5, floor: y + TS / 2 });
          this.parts.emit(x, y, { count: 4, colors: ['rgba(180,160,130,0.5)'], speed: [10, 40], life: [0.6, 1.1], size: [5, 9], shape: 'smoke', gravity: -30 });
          this.shake.add(e.v === T.ROCK ? 0.1 : 0.05);
          break;
        }
        case 'ore': {
          const col = e.s === 'howl' ? '#ff5fb0' : e.s === 'amber' ? '#ffb040' : '#ffd34a';
          this.parts.emit(x, y, { count: e.s === 'howl' ? 24 : 14, colors: [col, '#fff'], speed: [50, 180], life: [0.4, 0.9], size: [2, 4], shape: 'spark', drag: 2 });
          this.floats.add(x, y - 10, `${e.s === 'howl' ? 'うなり鉱' : e.s === 'amber' ? '琥珀' : '金'} +¥${e.v}`, col, e.s === 'howl' ? 18 : e.s === 'amber' ? 16 : 14, 1.1);
          break;
        }
        case 'howl':
          this.shake.add(0.35);
          this.parts.emit(x, y, { count: 3, colors: ['rgba(255,80,160,0.8)'], speed: [0, 0], life: [0.8, 1.2], size: [30, 60], shape: 'ring' });
          this.banners.push(s.swarm.phase === 'warn' && s.swarm.timer >= TUNE.warnTicks - 1 ? `うなり鉱が鳴った！ 群れ ${s.swarm.n} 体が ${Math.ceil(s.swarm.timer / 10)} 秒で来る` : 'うなり鉱が鳴った！ 騒ぎ +' + TUNE.noiseHowl, '#ff5fb0', 'howl', now, at);
          break;
        case 'bagFull':
          this.floats.addMerge(x, y - 10, '袋がいっぱい！ 受け皿へ', '#ffb0a0', 13, 1.2);
          break;
        case 'bank':
          this.floats.add(x, y - 30, `預けた +¥${e.v}`, '#ffe27a', 20, 1.4);
          this.parts.emit(x, y - 10, { count: 16, colors: ['#ffd34a', '#fff3b0'], speed: [60, 160], angle: -Math.PI / 2, spread: 1.2, life: [0.5, 1], size: [3, 5], shape: 'circle', gravity: 400 });
          break;
        case 'lamp':
          this.parts.emit(x, y, { count: 1, colors: ['rgba(255,230,150,0.9)'], speed: [0, 0], life: [0.7, 0.7], size: [TUNE.lampR * TS * 1.8, TUNE.lampR * TS * 2], shape: 'ring' });
          this.floats.add(x, y - 18, `照明 −¥${TUNE.lampCost}`, '#ffe9a0', 13, 1);
          break;
        case 'lampOut':
          this.parts.emit(x, y - 6, { count: 10, colors: ['#555', '#888'], speed: [10, 50], life: [0.6, 1.2], size: [4, 8], shape: 'smoke', gravity: -40 });
          this.banners.push('照明が消えた', '#ff9a3a', 'lampOut', now, at);
          break;
        case 'fill':
          this.parts.emit(x, y, { count: 10, colors: ['#7a5a36', '#5e4428'], speed: [30, 90], life: [0.3, 0.6], size: [3, 5], gravity: 400 });
          this.floats.addMerge(x, y - 10, '塞いだ', '#d8b98a', 12, 0.8);
          break;
        case 'flare':
          this.parts.emit(x, y, { count: 30, colors: ['#fff', '#ffb080', '#ff5040'], speed: [80, 260], life: [0.3, 0.8], size: [2, 4], shape: 'spark', drag: 2 });
          this.parts.emit(x, y, { count: 1, colors: ['rgba(255,180,150,0.9)'], speed: [0, 0], life: [0.5, 0.5], size: [TUNE.flareR * TS * 2, TUNE.flareR * TS * 2.2], shape: 'ring' });
          this.shake.add(0.15);
          break;
        case 'drill':
          this.floats.add(x, y - 18, `掘り機 −¥${TUNE.drillCost}`, '#9ef', 13, 1);
          this.shake.add(0.1);
          break;
        case 'drillOre':
          this.parts.emit(x, y, { count: 14, colors: ['#5ef0ff', '#fff'], speed: [40, 150], life: [0.4, 0.8], size: [2, 4], shape: 'spark', drag: 2 });
          this.floats.addSum(x, y - 10, 'drill', e.v ?? 0, '#5ef0ff', 13, 0.9, 80, (q) => `結晶 +¥${Math.round(q)}`);
          break;
        case 'collect':
          this.floats.add(x, y - 22, `回収 +¥${e.v}`, '#5ef0ff', 15, 1.1);
          break;
        case 'bugHit':
          this.parts.emit(x, y, { count: 8, colors: ['#9f6', '#ff9', '#fff'], speed: [60, 160], life: [0.2, 0.4], size: [2, 3], shape: 'spark' });
          this.floats.addMerge(x, y - 12, `${e.v}`, (e.v ?? 1) > 1 ? '#ffe27a' : '#fff', (e.v ?? 1) > 1 ? 16 : 13, 0.6, 30);
          this.swingT = now;
          this.shake.add(0.04);
          break;
        case 'bugDie':
        case 'burn':
          this.parts.emit(x, y, { count: 14, colors: e.kind === 'burn' ? ['#ffb040', '#ff6020', '#333'] : ['#8bd14a', '#4a6a2a', '#d8e88a'], speed: [60, 180], life: [0.3, 0.7], size: [3, 5], gravity: 300, drag: 1.5 });
          this.floats.addMerge(x, y - 14, e.kind === 'burn' ? '焼けた' : '撃退', e.kind === 'burn' ? '#ffb040' : '#bdf28a', 13, 0.8, 60);
          this.shake.add((e.v ?? 1) > 1 ? 0.2 : 0.07);
          break;
        case 'bite':
          this.hurtT = now;
          this.flash.hit('player', now, 160);
          this.floats.add(x, y - 18, `−${(e.v ?? 1).toFixed(1).replace(/\.0$/, '')}`, '#ff5a4a', 16, 0.8);
          this.shake.add(0.25);
          break;
        case 'chew':
          this.parts.emit(x, y, { count: 8, colors: ['#6b4a2a', '#333'], speed: [30, 90], life: [0.3, 0.6], size: [2, 4], gravity: 300 });
          if (e.v === T.FILL) this.floats.addMerge(x, y - 10, '塞いだ土を破られた', '#ff9a8a', 12, 1, 60);
          break;
        case 'lurk':
          this.parts.emit(x, y, { count: 10, colors: ['#333', '#6b4a2a'], speed: [30, 100], life: [0.3, 0.7], size: [3, 5], gravity: 300 });
          this.floats.add(x, y - 14, '闇から！', '#ff7a6a', 14, 1);
          this.shake.add(0.12);
          break;
        case 'warn':
          this.banners.push(
            e.s === 'final' ? `最後の群れ ${e.v} 体が ${TUNE.warnTicks / 10} 秒後に ${nestName(s.swarm.nest)}から — ポッドへ走れ` : `群れの予告: ${e.v} 体が ${Math.ceil(s.swarm.timer / 10)} 秒後に ${nestName(s.swarm.nest)}の巣穴から`,
            '#ff6b5a',
            'warn',
            now,
            at,
          );
          this.shake.add(0.2);
          break;
        case 'swarm':
          this.banners.push(`群れが来た！ ${e.v} 体`, '#ff3a3a', 'swarm', now, at);
          this.shake.add(0.4);
          break;
        case 'swarmEnd':
          this.banners.push(`群れが去った — ${nestName(s.swarm.nest)}の巣穴に琥珀が出た`, '#ffc060', 'swarmEnd', now, at);
          break;
        case 'amber':
          this.parts.emit(x, y, { count: 10, colors: ['#ffd070', '#ff9a30', '#fff3c0'], speed: [30, 120], life: [0.5, 1.1], size: [2, 4], shape: 'spark', drag: 2 });
          this.flash.hit(`t${e.x},${e.y}`, now, 400);
          break;
        case 'steal':
          this.parts.emit(x, y, { count: 12, colors: ['#334', '#9ad8ff'], speed: [40, 140], life: [0.3, 0.7], size: [2, 4], gravity: 200 });
          this.floats.add(x, y - 16, `奪われた −¥${e.v}`, '#9ad8ff', 15, 1.2);
          this.banners.push('闇の虫に袋から奪われた — 作業する所を照らせ', '#9ad8ff', 'steal', now, at);
          this.shake.add(0.15);
          break;
        case 'gnaw':
          // 群れの虫が受け皿をかじる（v0.3.0）: 受け皿から金のかけらが飛び散る
          this.parts.emit(x, y, { count: 8, colors: ['#ffd84a', '#c89a2a', '#ff6b5a'], speed: [40, 150], life: [0.3, 0.7], size: [2, 4], gravity: 260 });
          this.floats.add(x, y - 14, `かじられた −¥${Math.round((e.v ?? 0) * 10) / 10}`, '#ff8a5a', 14, 1.0);
          this.banners.push('群れが受け皿をかじっている！ 塞いで光の中で焼け・照明弾で止めろ', '#ff8a5a', 'gnaw', now, at);
          this.shake.add(0.1);
          break;
        case 'podWarn':
          this.banners.push(`帰りのポッドが 7:00 に着く（遠い所）。${tm(TUNE.endTick)} に出る`, '#9ad8ff', 'pod', now, at);
          break;
        case 'podLand':
          this.parts.emit(x, y, { count: 30, colors: ['#ccc', '#888', '#fff'], speed: [60, 240], life: [0.5, 1.2], size: [3, 7], gravity: 400 });
          this.banners.push('ポッドが着いた！ 乗れば持ち帰れる', '#9ad8ff', 'podLand', now, at);
          this.shake.add(0.6);
          break;
        case 'board':
          this.banners.push(`乗った！ ¥${Math.round(e.v ?? 0)} × ${multOf(s.hazard).toFixed(2)} = ${Math.round(s.metrics.score)} 点`, '#ffe27a', 'end', now, at);
          break;
        case 'down':
          this.banners.push(`倒れた… 受け皿の ${Math.round(leftOf(s.hazard) * 100)}% だけ（${Math.round(s.metrics.score)} 点）`, '#ff4a4a', 'end', now, at);
          this.shake.add(0.6);
          break;
        case 'left':
          this.banners.push(`置いていかれた… 受け皿の ${Math.round(leftOf(s.hazard) * 100)}% だけ（${Math.round(s.metrics.score)} 点）`, '#ff4a4a', 'end', now, at);
          break;
      }
    }
  }

  // ─────────────── 描く ───────────────

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    ctx.save();
    ctx.fillStyle = '#0c0a0e';
    ctx.fillRect(0, 0, this.W, this.H);
    const sh = this.shake.offset(now, 9);
    ctx.save();
    ctx.translate(sh.x, HUD + sh.y);
    this.drawBoard(s, now);
    ctx.restore();
    this.drawHud(s, now);
    this.drawLegendBar();
    this.drawBanner(now, s);
    this.drawHazardCard(s);
    // 被弾で画面の縁が赤く
    const hk = 1 - clamp01((now - this.hurtT) / 400);
    if (hk > 0) {
      const g = ctx.createRadialGradient(this.W / 2, HUD + (TUNE.H * TS) / 2, TUNE.H * TS * 0.35, this.W / 2, HUD + (TUNE.H * TS) / 2, this.W * 0.6);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(255,30,20,${0.45 * hk})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, HUD, this.W, TUNE.H * TS);
    }
    ctx.restore();
  }

  private drawBoard(s: GameState, now: number): void {
    const ctx = this.ctx;
    const { W, H, grid } = s;
    // マス
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const t = grid[y * W + x];
        const px = x * TS;
        const py = y * TS;
        switch (t) {
          case T.AIR:
            tileTunnel(ctx, px, py, TS, x, y, false, false);
            break;
          case T.DIRT:
            tileDirt(ctx, px, py, TS, x, y);
            break;
          case T.ROCK:
            tileRock(ctx, px, py, TS, x, y);
            break;
          case T.GOLD:
            tileOre(ctx, px, py, TS, x, y, '#ffd34a');
            break;
          case T.CRYS:
            tileRock(ctx, px, py, TS, x, y, '#3d4656');
            drawCrystal(ctx, px, py, TS, now / 1000 + x, 0);
            break;
          case T.HOWL:
            tileHowl(ctx, px, py, TS, x, y, now);
            break;
          case T.FILL:
            tileFill(ctx, px, py, TS, x, y, 0);
            break;
          case T.AMBER:
            tileAmber(ctx, px, py, TS, x, y, now);
            break;
          case T.BED:
            tileRock(ctx, px, py, TS, x, y, '#24232b');
            break;
          case T.NEST: {
            const ni = s.nests.findIndex((n) => n.x === x && n.y === y);
            const w = s.swarm.phase === 'warn' && s.swarm.nest === ni ? 1 - s.swarm.timer / TUNE.warnTicks : 0;
            tileNestHole(ctx, px, py, TS, w, now);
            break;
          }
        }
        const d = s.dmg[y * W + x];
        if (d > 0 && t !== T.AIR) {
          const hp = t === T.DIRT ? TUNE.hpDirt : t === T.ROCK ? TUNE.hpRock : t === T.GOLD ? TUNE.hpGold : t === T.HOWL ? TUNE.hpHowl : t === T.AMBER ? TUNE.hpAmber : 1;
          drawCracks(ctx, px, py, TS, clamp01(d / hp), x, y);
        }
        const f = this.flash.level(`t${x},${y}`, now, 110);
        if (f > 0) {
          ctx.fillStyle = `rgba(255,255,255,${0.35 * f})`;
          ctx.fillRect(px, py, TS, TS);
        }
      }
    // 受け皿（降りたポッド）
    const dx = s.depot.x * TS + TS / 2;
    const dy = s.depot.y * TS + TS / 2;
    drawDropship(ctx, dx, dy, TS * 1.2, 0, now / 1000);
    ctx.fillStyle = '#ffe27a';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('受け皿', dx, dy - TS * 0.9);
    // 帰りのポッド
    if (s.pod.state !== 'none') {
      const px = s.pod.x * TS + TS / 2;
      const py = s.pod.y * TS + TS / 2;
      if (s.pod.state === 'landed') drawDropship(ctx, px, py, TS * 1.2, 0, now / 1000);
      else {
        const left = (TUNE.podLandTick - s.tick) / 10;
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#9ad8ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(px - TS * 0.75, py - TS * 0.75, TS * 1.5, TS * 1.5);
        ctx.restore();
        ctx.fillStyle = '#9ad8ff';
        ctx.fillText(`ポッド ${Math.ceil(left)} 秒`, px, py - TS * 0.9);
        drawDropship(ctx, px, py - (left / 30) * TS * 3 - 4, TS, Math.min(1, left / 30), now / 1000);
      }
    }
    // 照明・掘り機・照明弾
    for (const l of s.lamps) drawCaveLamp(ctx, l.x * TS, l.y * TS, TS, l.fuel / TUNE.lampFuel, now, 0);
    for (const d of s.drills) {
      const aim = d.tx >= 0 ? Math.atan2(d.ty - d.y, d.tx - d.x) : 0;
      drawDrill(ctx, d.x * TS, d.y * TS, TS, aim, d.on ? now / 60 : 0, d.on, d.buf / TUNE.drillBuf);
      if (d.buf > 0) {
        ctx.fillStyle = '#5ef0ff';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(`¥${d.buf * TUNE.valCrys}`, d.x * TS + TS / 2, d.y * TS - 2);
      }
      if (!d.on && d.tx >= 0) {
        ctx.fillStyle = '#ff9a8a';
        ctx.font = '10px sans-serif';
        ctx.fillText('暗くて止まっている', d.x * TS + TS / 2, d.y * TS + TS + 10);
      }
    }
    for (const f of s.flares) drawFlareStick(ctx, f.x * TS + TS / 2, f.y * TS + TS, TS, Math.min(1, f.t / 30), now);
    // 虫
    const keys: number[] = [];
    for (const b of s.bugs) {
      keys.push(b.id);
      const ip = this.interp.get(b.id, b.x, b.y, now);
      const cx = ip.x * TS + TS / 2;
      const cy = ip.y * TS + TS / 2;
      const size = b.kind === 'charger' ? TS * 1.1 : TS * 0.82;
      const cling = this.clingOf(s, Math.round(ip.x), Math.round(ip.y));
      if (cling === 'floor') drawShadow(ctx, cx, cy + TS * 0.44, size * 0.55);
      const adjP = Math.abs(b.x - s.player.x) + Math.abs(b.y - s.player.y) <= 1;
      drawCaveBug(ctx, cx, cy + (cling === 'floor' ? TS * 0.08 : 0), size, b.kind, b.face, {
        walk: ip.moving ? ip.walk : 0,
        flash: b.stun > 0 ? 0.5 : 0,
        swarm: b.swarm,
        t: now / 1000,
        cling,
        bite: adjP ? 0.5 + 0.5 * Math.sin(now / 70) : 0,
      });
      if (b.hp < b.maxHp) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(cx - 10, cy - size * 0.6, 20, 3);
        ctx.fillStyle = '#9f6';
        ctx.fillRect(cx - 10, cy - size * 0.6, 20 * clamp01(b.hp / b.maxHp), 3);
      }
    }
    this.interp.keep([...keys, 'p']);
    // プレイヤー
    const p = s.player;
    const ip = this.interp.get('p', p.x, p.y, now);
    const pcx = ip.x * TS + TS / 2;
    const pcy = ip.y * TS + TS / 2;
    drawShadow(ctx, pcx, pcy + TS * 0.45, TS * 0.5);
    const sw = clamp01((now - this.swingT) / 220);
    drawPlayer(ctx, pcx, pcy, TS, {
      face: p.face,
      tool: 'pick',
      lamp: true,
      walk: ip.walk,
      swing: sw < 1 ? Math.sin(sw * Math.PI) : 0,
      flash: this.flash.level('player', now, 160),
      idle: now,
      body: '#e07b39',
    });
    // 光の幕
    const spots = [
      { x: pcx, y: pcy, r: TS * 2.2, power: 0.85, flicker: 0.05 },
      { x: dx, y: dy, r: TUNE.depotR * TS * 1.25, power: 1 },
    ];
    for (const l of s.lamps) spots.push({ x: l.x * TS + TS / 2, y: l.y * TS + TS / 2, r: TUNE.lampR * TS * 1.25 * (0.6 + 0.4 * (l.fuel / TUNE.lampFuel)), power: 1, flicker: 0.06 });
    for (const f of s.flares) spots.push({ x: f.x * TS + TS / 2, y: f.y * TS + TS / 2, r: TUNE.flareR * TS * 1.25, power: Math.min(1, f.t / 30), flicker: 0.15 });
    if (s.pod.state === 'landed') spots.push({ x: s.pod.x * TS + TS / 2, y: s.pod.y * TS + TS / 2, r: TUNE.podR * TS * 1.3, power: 1 });
    for (const d of s.drills) if (d.on) spots.push({ x: d.x * TS + TS / 2, y: d.y * TS + TS / 2, r: TS * 0.9, power: 0.6, flicker: 0.2 });
    this.light.draw(ctx, 0, 0, W * TS, H * TS, 0.86, '#05040a', spots, now);
    // 照らされた範囲の縁（点線）
    ctx.save();
    ctx.strokeStyle = 'rgba(255,220,130,0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!s.lit[y * W + x]) continue;
        if (x + 1 < W && !s.lit[y * W + x + 1]) (ctx.moveTo((x + 1) * TS, y * TS), ctx.lineTo((x + 1) * TS, (y + 1) * TS));
        if (x > 0 && !s.lit[y * W + x - 1]) (ctx.moveTo(x * TS, y * TS), ctx.lineTo(x * TS, (y + 1) * TS));
        if (y + 1 < H && !s.lit[(y + 1) * W + x]) (ctx.moveTo(x * TS, (y + 1) * TS), ctx.lineTo((x + 1) * TS, (y + 1) * TS));
        if (y > 0 && !s.lit[(y - 1) * W + x]) (ctx.moveTo(x * TS, y * TS), ctx.lineTo((x + 1) * TS, y * TS));
      }
    ctx.stroke();
    ctx.restore();
    // 予告と群れの間: 巣穴から自分までの虫の道（赤い点線）と、隣を塞いだらどう曲がるか（黄色の点線）
    if (s.swarm.phase !== 'quiet') this.drawBugPath(s, now);
    // 闇の中でも光る虫の目・うなり鉱・巣穴の予告
    for (const b of s.bugs) {
      const ip2 = this.interp.get(b.id, b.x, b.y, now);
      const cx = ip2.x * TS + TS / 2 + b.face * 5;
      const cy = ip2.y * TS + TS / 2 - 3;
      ctx.fillStyle = b.swarm ? '#ff4030' : '#ffb030';
      ctx.beginPath();
      ctx.arc(cx - 3, cy, 2, 0, Math.PI * 2);
      ctx.arc(cx + 3, cy, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    // 群れの残り数を先頭の虫（自分に一番近い群れの虫）の上に出す（v0.3.0）
    const sws = s.bugs.filter((b) => b.swarm && b.hp > 0);
    if (sws.length) {
      const lead = sws.reduce((a, b) => (Math.abs(b.x - p.x) + Math.abs(b.y - p.y) < Math.abs(a.x - p.x) + Math.abs(a.y - p.y) ? b : a));
      const ip3 = this.interp.get(lead.id, lead.x, lead.y, now);
      const lx = ip3.x * TS + TS / 2;
      const ly = ip3.y * TS - 6;
      const msg = `残り ${sws.length + s.swarm.left}`;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      const w = ctx.measureText(msg).width + 8;
      ctx.fillStyle = 'rgba(40,0,0,0.75)';
      ctx.fillRect(lx - w / 2, ly - 11, w, 15);
      ctx.fillStyle = '#ff8a7a';
      ctx.fillText(msg, lx, ly);
    }
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== T.HOWL) continue;
      const pu = 0.5 + 0.5 * Math.sin(now / 260 + i);
      ctx.strokeStyle = `rgba(255,95,176,${0.25 + 0.4 * pu})`;
      ctx.lineWidth = 2;
      ctx.strokeRect((i % W) * TS + 2, ((i / W) | 0) * TS + 2, TS - 4, TS - 4);
    }
    // 結晶はうっすら見える（掘り機で取る宝の場所）
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== T.CRYS || s.lit[i]) continue;
      ctx.fillStyle = `rgba(94,240,255,${0.18 + 0.08 * Math.sin(now / 500 + i)})`;
      ctx.fillRect((i % W) * TS + TS * 0.35, ((i / W) | 0) * TS + TS * 0.35, TS * 0.3, TS * 0.3);
    }
    if (s.swarm.phase === 'warn') {
      const n = s.nests[s.swarm.nest];
      const cx = n.x * TS + TS / 2;
      const cy = n.y * TS + TS / 2;
      const pu = 0.5 + 0.5 * Math.sin(now / 120);
      ctx.strokeStyle = `rgba(255,60,60,${0.5 + 0.4 * pu})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, TS * (0.8 + 0.3 * pu), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ff6b5a';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      const tx = Math.min(W * TS - 70, Math.max(70, cx));
      const ty = cy - TS * 1.1 < 14 ? cy + TS * 1.4 : cy - TS * 1.1;
      ctx.fillText(`${s.swarm.n} 体 · ${Math.ceil(s.swarm.timer / 10)} 秒`, tx, ty);
    }
    // 帰る時はポッドへの矢印
    if (s.pod.state !== 'none') {
      const ang = Math.atan2(s.pod.y - p.y, s.pod.x - p.x);
      if (Math.hypot(s.pod.x - p.x, s.pod.y - p.y) > 2) drawGuideArrow(ctx, pcx + Math.cos(ang) * TS * 1.3, pcy + Math.sin(ang) * TS * 1.3, ang, 12, now, '#9ad8ff');
    }
    // 自分の印（暗くても分かる）
    ctx.strokeStyle = 'rgba(255,230,150,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(pcx, pcy + TS * 0.46, TS * 0.4, TS * 0.12, 0, 0, Math.PI * 2);
    ctx.stroke();
    this.parts.draw(ctx, 0, 0);
    this.floats.draw(ctx, 0, 0);
  }

  private drawBugPath(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = s.W;
    const key = `${s.tick}`;
    const pc = this.pathCache;
    if (pc.key !== key) {
      pc.key = key;
      pc.path = this.bugPath(s, s.swarm.nest);
      // 自分の隣で、虫の道が通る空洞（＝塞げるマス）
      const pi = pc.path.length >= 2 ? pc.path[pc.path.length - 2] : -1;
      const ok = pi >= 0 && s.grid[pi] === T.AIR && !(pi % W === s.depot.x && ((pi / W) | 0) === s.depot.y) && s.player.soil > 0;
      pc.block = ok ? pi : -1;
      pc.alt = ok ? this.bugPath(s, s.swarm.nest, pi) : [];
    }
    const litN = (path: number[]) => path.filter((i) => s.lit[i]).length;
    const line = (path: number[], col: string, off: number, dash: number[]) => {
      if (path.length < 2) return;
      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.5;
      ctx.setLineDash(dash);
      ctx.lineDashOffset = -now / 40;
      ctx.beginPath();
      path.forEach((i, k) => {
        const x = (i % W) * TS + TS / 2 + off;
        const y = ((i / W) | 0) * TS + TS / 2 + off;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    };
    const a = s.swarm.phase === 'warn' ? 0.75 : 0.4;
    line(pc.path, `rgba(255,70,60,${a})`, 0, [6, 6]);
    if (pc.block >= 0 && pc.alt.length) {
      // 黄色は赤と分かれた所からだけ引く（同じ道を重ねて塗らない、v0.3.0）
      const onRed = new Set(pc.path);
      let k0 = 0;
      while (k0 < pc.alt.length - 1 && pc.alt[k0] === pc.path[k0]) k0++;
      const fork = pc.alt.slice(Math.max(0, k0 - 1));
      line(fork, `rgba(255,220,90,${Math.min(1, a + 0.2)})`, 0, [3, 4]);
      for (const i of fork) {
        if (onRed.has(i)) continue;
        ctx.fillStyle = `rgba(255,220,90,${a * 0.5})`;
        ctx.beginPath();
        ctx.arc((i % W) * TS + TS / 2, ((i / W) | 0) * TS + TS / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      const bx = (pc.block % W) * TS;
      const by = ((pc.block / W) | 0) * TS;
      ctx.save();
      ctx.strokeStyle = `rgba(255,220,90,${0.6 + 0.3 * Math.sin(now / 150)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(bx + 2, by + 2, TS - 4, TS - 4);
      ctx.restore();
      const l0 = litN(pc.path);
      const l1 = litN(pc.alt);
      const msg = `F で塞ぐと: 道 ${pc.path.length - 1}→${pc.alt.length - 1} マス・光の中 ${l0}→${l1}`;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      const tx = Math.min(W * TS - 150, Math.max(150, bx + TS / 2));
      const ty = by > 30 ? by - 6 : by + TS + 14;
      const w = ctx.measureText(msg).width + 10;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(tx - w / 2, ty - 12, w, 16);
      ctx.fillStyle = l1 > l0 ? '#ffe27a' : '#ccc';
      ctx.fillText(msg, tx, ty);
    }
  }

  /** ラン前の危険度のカード（最初の数秒、または選び直せる間） */
  private drawHazardCard(s: GameState): void {
    if (s.tick > 30) return;
    const ctx = this.ctx;
    const cw = 172;
    const x0 = (this.W - cw * 5 - 16) / 2;
    const y0 = HUD + 40;
    ctx.save();
    ctx.fillStyle = 'rgba(8,6,12,0.82)';
    ctx.fillRect(x0 - 12, y0 - 34, cw * 5 + 40, 236);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(s.tick === 0 ? '危険度を選ぶ（1〜5 キー）→ Enter か動くキーで出発 — 倍率は高いほど上、倒れた時に残る分は下' : '危険度を選ぶ（1〜5 キーで選び直し）— 倍率は高いほど上、倒れた時に残る分は下', this.W / 2, y0 - 10);
    for (let h = 1; h <= 5; h++) {
      const x = x0 + (h - 1) * (cw + 4);
      const on = h === s.hazard;
      ctx.fillStyle = on ? 'rgba(255,226,122,0.18)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(x, y0, cw, 190);
      ctx.strokeStyle = on ? '#ffe27a' : '#555';
      ctx.lineWidth = on ? 3 : 1;
      ctx.strokeRect(x, y0, cw, 190);
      ctx.fillStyle = ['#9f9', '#cf9', '#fd6', '#f96', '#f55'][h - 1];
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`${h} ${HAZ_NAME[h]}`, x + cw / 2, y0 + 28);
      ctx.fillStyle = '#ffe27a';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(`×${multOf(h).toFixed(2)}`, x + cw / 2, y0 + 62);
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#ddd';
      const rows = [
        `最初の群れ ${swarmSize(0, h, false)} 体`,
        `噛む強さ ${HAZ.dmg[h - 1]}`,
        `騒ぎの溜まり ×${noiseOf(h).toFixed(1)}`,
        `闇の虫 ×${HAZ.ambush[h - 1]}`,
      ];
      rows.forEach((r, k) => ctx.fillText(r, x + cw / 2, y0 + 90 + k * 19));
      const lk = leftOf(h);
      ctx.fillStyle = lk < 0.2 ? '#ff7a6a' : '#bbb';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(`倒れたら受け皿の ${Math.round(lk * 100)}%`, x + cw / 2, y0 + 176);
    }
    ctx.restore();
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const m = s.metrics;
    const p = s.player;
    ctx.fillStyle = '#15121a';
    ctx.fillRect(0, 0, this.W, HUD);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`${tm(s.tick)} / ${tm(TUNE.endTick)}`, 10, 24);
    ctx.fillStyle = ['#9f9', '#cf9', '#fd6', '#f96', '#f55'][s.hazard - 1];
    ctx.fillText(`危険度 ${s.hazard}（${HAZ_NAME[s.hazard]}）×${m.mult.toFixed(2)}`, 120, 24);
    ctx.fillStyle = '#ffe27a';
    ctx.fillText(`受け皿 ¥${Math.round(m.banked)} → ${Math.round(m.banked * m.mult)} 点`, 400, 24);
    // HP
    ctx.fillStyle = '#333';
    ctx.fillRect(700, 10, 140, 14);
    ctx.fillStyle = p.hp > p.maxHp * 0.4 ? '#5c5' : '#e44';
    ctx.fillRect(700, 10, 140 * clamp01(p.hp / p.maxHp), 14);
    ctx.fillStyle = '#fff';
    ctx.font = '12px sans-serif';
    ctx.fillText(`HP ${Math.ceil(p.hp)}/${p.maxHp}`, 846, 22);
    // 2 行目: 袋
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#ddd';
    ctx.fillText(
      `袋 ${bagCount(p.bag)}/${TUNE.bagCap}（¥${bagValue(p.bag)}: 金 ${p.bag.gold}・結晶 ${p.bag.crys}・うなり ${p.bag.howl}・琥珀 ${p.bag.amber}）　土 ${p.soil}/${TUNE.soilCap}　照明弾 ${p.flares}/${TUNE.flareMax}　照明 ${s.lamps.length}　掘り機 ${s.drills.length}/${TUNE.drillMax}`,
      10,
      46,
    );
    // 3 行目: 騒ぎの棒と予告
    const sw = s.swarm;
    const bx = 10;
    const by = 56;
    const bw = 220;
    ctx.fillStyle = '#333';
    ctx.fillRect(bx, by, bw, 12);
    const k = clamp01(sw.noise / TUNE.noiseMax);
    ctx.fillStyle = sw.phase === 'quiet' ? (k > 0.7 ? '#f96' : '#c9a') : '#f44';
    ctx.fillRect(bx, by, bw * k, 12);
    ctx.strokeStyle = '#ff5fb0';
    const hk = clamp01((sw.noise + TUNE.noiseHowl) / TUNE.noiseMax);
    if (sw.phase === 'quiet') {
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(bx + bw * k, by, bw * (hk - k), 12);
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#fff';
    ctx.font = '13px sans-serif';
    let line = '';
    if (sw.phase === 'quiet') {
      const f = howlForecast(s);
      line = `騒ぎ ${Math.floor(sw.noise)}/100　次の群れ ${sw.n} 体　｜　うなり鉱を今掘ると: ${f.now ? `群れ ${f.n} 体が ${f.sec} 秒で来る` : `騒ぎ +${TUNE.noiseHowl}（あと ${f.sec} 秒で群れ）`}`;
    } else if (sw.phase === 'warn') line = `群れの予告！ ${sw.n} 体が ${Math.ceil(sw.timer / 10)} 秒後に${['左の壁', '右の壁', '底'][sw.nest]}から${sw.called ? '（自分で呼んだ）' : ''}${sw.final ? '（最後の群れ）' : ''}`;
    else line = `群れ！ 残り ${s.bugs.filter((b) => b.swarm).length + sw.left} 体　受け皿の隣の虫はかじる（−¥${(TUNE.gnaw * (HAZ.dmg[s.hazard - 1])).toFixed(1)}/回、かじられた ¥${Math.round(s.metrics.gnawed)}）・照らした所で叩くと 2 倍`;
    if (s.pod.state === 'coming') line += `　｜　ポッドまで ${Math.ceil((TUNE.podLandTick - s.tick) / 10)} 秒`;
    if (s.pod.state === 'landed') line += `　｜　ポッドが出るまで ${Math.ceil((TUNE.endTick - s.tick) / 10)} 秒`;
    ctx.fillText(line, bx + bw + 10, by + 11);
    if (s.over) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, HUD + TUNE.H * TS * 0.38, this.W, 70);
      ctx.fillStyle = m.boarded ? '#ffe27a' : '#ff6b5a';
      ctx.font = 'bold 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        m.boarded ? `帰還！ ¥${Math.round(m.banked)} × ${m.mult.toFixed(2)} = ${Math.round(m.score)} 点` : `${s.died ? '倒れた' : '置いていかれた'}… ${Math.round(m.score)} 点（受け皿の ${Math.round(leftOf(s.hazard) * 100)}%）`,
        this.W / 2,
        HUD + TUNE.H * TS * 0.38 + 34,
      );
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#ddd';
      ctx.fillText(`手で掘った ¥${m.handYen}（琥珀 ¥${m.amberYen}）・掘り機の結晶 ¥${m.drillYen}・奪われた ¥${m.stolen}・撃退 ${m.bugsKilled}（光で焼けた ${m.burned}）・群れ ${m.swarms} 回　Enter でもう一度`, this.W / 2, HUD + TUNE.H * TS * 0.38 + 58);
      ctx.textAlign = 'left';
    }
    void now;
  }

  private drawLegendBar(): void {
    const ctx = this.ctx;
    const y = HUD + TUNE.H * TS + 6;
    ctx.fillStyle = '#15121a';
    ctx.fillRect(0, y - 6, this.W, LEG);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { tool: 'pick', lamp: true, body: '#e07b39' }) },
      { label: '虫', draw: (c, x, yy, s) => drawCaveBug(c, x + s / 2, yy + s / 2, s, 'mite', 1, { swarm: true }) },
      { label: '闇の虫（奪う）', draw: (c, x, yy, s) => drawCaveBug(c, x + s / 2, yy + s / 2, s, 'lurk', 1, {}) },
      { label: '土', draw: (c, x, yy, s) => tileDirt(c, x, yy, s, 1, 1) },
      { label: '岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 1, 1) },
      { label: `金鉱¥${TUNE.valGold}`, draw: (c, x, yy, s) => tileOre(c, x, yy, s, 1, 1, '#ffd34a') },
      { label: `うなり鉱¥${TUNE.valHowl}（呼ぶ）`, draw: (c, x, yy, s) => tileHowl(c, x, yy, s, 1, 1, 0) },
      { label: `硬い結晶¥${TUNE.valCrys}（掘り機）`, draw: (c, x, yy, s) => (tileRock(c, x, yy, s, 1, 1, '#3d4656'), drawCrystal(c, x, yy, s, 0, 0)) },
      { label: `巣の琥珀¥${TUNE.valAmber}`, draw: (c, x, yy, s) => tileAmber(c, x, yy, s, 1, 1, 0) },
      { label: '塞いだ土', draw: (c, x, yy, s) => tileFill(c, x, yy, s, 1, 1) },
      { label: '照明', draw: (c, x, yy, s) => drawCaveLamp(c, x, yy, s, 1, 0) },
      { label: '掘り機', draw: (c, x, yy, s) => drawDrill(c, x, yy, s, 0, 0, true, 0) },
      { label: '巣穴', draw: (c, x, yy, s) => tileNestHole(c, x, yy, s, 0, 0) },
    ];
    drawLegend(ctx, 8, y + 2, 24, items, this.W - 16);
  }

  private drawBanner(now: number, s: GameState): void {
    const b = this.banners.get(now, 2400, 6000, s.tick * 100);
    if (!b) return;
    const ctx = this.ctx;
    const k = b.k;
    const a = k < 0.12 ? easeOutBack(k / 0.12) : k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
    const y = HUD + TUNE.H * TS - 48;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    const text = b.b.text + (b.b.n > 1 ? ` ×${b.b.n}` : '');
    const w = ctx.measureText(text).width + 40;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(this.W / 2 - w / 2, y - 26 * Math.min(1, a), w, 40);
    ctx.fillStyle = b.b.color;
    ctx.fillText(text, this.W / 2, y + 2);
    ctx.restore();
  }
}

export { idx };
