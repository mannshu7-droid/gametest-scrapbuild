/**
 * 066-flagship-lurelight の描画。core の state を読むだけ（core は触らない）。
 * 見下ろしの暗い森の空き地。焚き火と灯の光の輪だけが明るい（Light の幕）。照らされた範囲の縁を点線で囲み、怪物の目は闇でも光る。
 * 盤面の下に大きな「角笛のカード」（今呼ぶと n 体が m 秒で・琥珀 ¥k／待つと）を出す（064・065 の持ち越し: 盤面の中の 7px の札を盤面の下の大きなカードへ）。
 * 出来事（state.events）を拾って、破片・きらめき・数字・揺れ・帯にする。描画は requestAnimationFrame（main.ts の startLoop）、ロジックは 10tps。
 */
import { T, type GameState, type GameEvent } from '../core/types';
import { TUNE, HAZ, HAZ_NAME, bagValue, multOf, leftOf, hornForecast, amberCount, amberValue, strayNear } from '../core/game';
import {
  drawPlayer,
  drawShadow,
  drawLegend,
  drawCracks,
  tileGrass,
  drawTree,
  drawSmallRock,
  tileOre,
  drawCrystal,
  drawCampfire,
  drawCaveLamp,
  drawDrill,
  drawEnemy,
  tileNestHole,
  tileAmber,
  drawGuideArrow,
  drawLurkHand,
  drawHorn,
  type LegendItem,
} from './sprites';
import { Interp, Particles, Floaters, Shake, Flash, Light, BannerQueue, clamp01, easeOutBack } from './juice';

export const TS = 32;
const tm = (k: number) => `${Math.floor(k / 600)}:${String(Math.floor(k / 10) % 60).padStart(2, '0')}`;
const HUD = 64;
const CARD = 58;
const LEG = 58;
const denName = (i: number) => ['上', '右', '下', '左'][i] ?? '';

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
  private hornT = -1e9;
  private lastTick = -1;
  /** ラン前の危険度のカードを出す（人が遊ぶ時、出発前） */
  showHazardCard = false;
  readonly W: number;
  readonly H: number;

  constructor(public canvas: HTMLCanvasElement) {
    this.W = TUNE.W * TS;
    this.H = HUD + TUNE.H * TS + CARD + LEG;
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
    for (const e of evs) {
      const x = X(e.x);
      const y = Y(e.y);
      switch (e.kind) {
        case 'dig': {
          this.swingT = now;
          const c = e.v === T.AMBER ? '#ffb040' : '#c8d0dc';
          this.parts.emit(x, y, { count: 6, colors: [c, '#777', '#ddd'], speed: [40, 130], life: [0.25, 0.5], size: [2, 4], drag: 3 });
          this.flash.hit(`t${e.x},${e.y}`, now, 110);
          this.shake.add(0.03);
          break;
        }
        case 'hard':
          this.swingT = now;
          this.parts.emit(x, y, { count: 6, colors: ['#9ef', '#fff'], speed: [40, 120], life: [0.2, 0.4], size: [2, 3], shape: 'spark' });
          this.floats.addMerge(x, y - 8, '硬すぎる！ 採り機で（G）', '#9ef', 12, 0.9);
          break;
        case 'ore': {
          const col = e.s === 'amber' ? '#ffb040' : '#e6eef8';
          this.parts.emit(x, y, { count: 14, colors: [col, '#fff'], speed: [50, 180], life: [0.4, 0.9], size: [2, 4], shape: 'spark', drag: 2 });
          this.floats.add(x, y - 10, `${e.s === 'amber' ? '琥珀' : '銀'} +¥${e.v}`, e.s === 'amber' ? '#ffc060' : '#e6eef8', e.s === 'amber' ? 16 : 14, 1.0);
          break;
        }
        case 'bagFull':
          this.floats.addMerge(x, y - 10, '袋がいっぱい！ 焚き火へ', '#ffb0a0', 13, 1.2);
          break;
        case 'bank':
          this.floats.add(x, y - 30, `預けた +¥${e.v}`, '#ffe27a', 20, 1.4);
          this.parts.emit(x, y - 10, { count: 16, colors: ['#ffd34a', '#fff3b0'], speed: [60, 160], angle: -Math.PI / 2, spread: 1.2, life: [0.5, 1], size: [3, 5], shape: 'circle', gravity: 400 });
          break;
        case 'lamp':
          this.parts.emit(x, y, { count: 1, colors: ['rgba(255,230,150,0.9)'], speed: [0, 0], life: [0.7, 0.7], size: [TUNE.lampR * TS * 1.8, TUNE.lampR * TS * 2], shape: 'ring' });
          this.floats.add(x, y - 18, `灯 −¥${TUNE.lampCost}`, '#ffe9a0', 13, 1);
          break;
        case 'lampOut':
          this.parts.emit(x, y - 6, { count: 12, colors: ['#555', '#888'], speed: [10, 50], life: [0.6, 1.2], size: [4, 8], shape: 'smoke', gravity: -40 });
          this.banners.push('灯がかじり倒された — 暗くなった', '#ff9a3a', 'lampOut', now, at);
          this.shake.add(0.15);
          break;
        case 'harv':
          this.floats.add(x, y - 18, `採り機 −¥${TUNE.harvCost}`, '#9ef', 13, 1);
          this.shake.add(0.1);
          break;
        case 'harvOut':
          this.parts.emit(x, y, { count: 16, colors: ['#9ef', '#555', '#ccc'], speed: [40, 160], life: [0.4, 0.9], size: [3, 5], gravity: 200 });
          this.banners.push('採り機が壊された', '#ff9a3a', 'harvOut', now, at);
          this.shake.add(0.2);
          break;
        case 'crys':
          this.parts.emit(x, y, { count: 12, colors: ['#5ef0ff', '#fff'], speed: [40, 150], life: [0.4, 0.8], size: [2, 4], shape: 'spark', drag: 2 });
          this.floats.addSum(x, y - 10, 'crys', e.v ?? 0, '#5ef0ff', 13, 0.9, 80, (q) => `結晶 +¥${Math.round(q)}（焚き火へ）`);
          break;
        case 'monHit':
          this.parts.emit(x, y, { count: 8, colors: ['#f96', '#ff9', '#fff'], speed: [60, 160], life: [0.2, 0.4], size: [2, 3], shape: 'spark' });
          this.floats.addMerge(x, y - 12, `${e.v}`, (e.v ?? 1) > 1 ? '#ffe27a' : '#fff', (e.v ?? 1) > 1 ? 16 : 13, 0.6, 30);
          this.flash.hit(`m${e.x},${e.y}`, now, 120);
          this.swingT = now;
          this.shake.add(0.05);
          break;
        case 'scorch':
          this.parts.emit(x, y, { count: 3, colors: ['#ffb040', '#ff6020'], speed: [10, 40], life: [0.3, 0.6], size: [2, 3], gravity: -60 });
          break;
        case 'monDie':
        case 'burn':
          this.parts.emit(x, y, { count: 16, colors: e.kind === 'burn' ? ['#ffb040', '#ff6020', '#333'] : ['#b05a8a', '#5a2a4a', '#e8a0c8'], speed: [60, 180], life: [0.3, 0.7], size: [3, 5], drag: 2 });
          this.floats.addMerge(x, y - 14, e.kind === 'burn' ? '焼けた' : '撃退', e.kind === 'burn' ? '#ffb040' : '#f0b0d8', 13, 0.8, 60);
          this.shake.add((e.v ?? 1) > 1 ? 0.22 : 0.07);
          break;
        case 'bite':
          this.hurtT = now;
          this.flash.hit('player', now, 160);
          this.floats.add(x, y - 18, `−${(e.v ?? 1).toFixed(1).replace(/\.0$/, '')}`, '#ff5a4a', 16, 0.8);
          this.shake.add(0.25);
          break;
        case 'chew':
          this.parts.emit(x, y, { count: 5, colors: ['#ffcf70', '#555'], speed: [30, 90], life: [0.3, 0.5], size: [2, 3] });
          this.flash.hit(`s${e.x},${e.y}`, now, 120);
          break;
        case 'stray':
          this.parts.emit(x, y, { count: 8, colors: ['#a07a3a', '#5a4020', '#ffd070'], speed: [20, 70], life: [0.4, 0.8], size: [2, 4], shape: 'smoke', gravity: -10 });
          this.floats.addMerge(x, y - 14, 'はぐれ虫', '#ffd070', 13, 0.9, 80);
          if (e.v === 1) this.banners.push('気配が高い — 巣穴からはぐれ虫が出始めた（呼ぶなら今）', '#ffd070', 'stray', now, at);
          break;
        case 'lurk':
          this.parts.emit(x, y, { count: 12, colors: ['#1c1430', '#3a2a5a'], speed: [20, 80], life: [0.5, 0.9], size: [4, 7], shape: 'smoke', gravity: -20 });
          this.floats.add(x, y - 14, '闇の手！', '#9ad8ff', 15, 1);
          this.banners.push('暗い所に居すぎた — 闇の手が袋を狙う', '#9ad8ff', 'lurk', now, at);
          this.shake.add(0.12);
          break;
        case 'steal':
          this.parts.emit(x, y, { count: 12, colors: ['#334', '#9ad8ff'], speed: [40, 140], life: [0.3, 0.7], size: [2, 4], gravity: 200 });
          this.floats.add(x, y - 16, `奪われた −¥${e.v}`, '#9ad8ff', 15, 1.2);
          this.shake.add(0.15);
          break;
        case 'horn':
          this.hornT = now;
          this.shake.add(0.35);
          this.parts.emit(x, y, { count: 3, colors: ['rgba(255,120,90,0.8)'], speed: [0, 0], life: [0.8, 1.2], size: [30, 70], shape: 'ring' });
          break;
        case 'strayBack':
          this.floats.addMerge(x, y - 26, `はぐれ虫 ${e.v} 匹が巣へ帰る`, '#ffd070', 13, 1.1, 80);
          break;
        case 'warn':
          this.banners.drop('stray');
          this.banners.push(
            e.s === 'called'
              ? `角笛で呼んだ！ ${e.v} 体が ${Math.ceil(s.swarm.timer / 10)} 秒後に${denName(s.swarm.den)}の巣穴から（琥珀 ×${TUNE.amberCalledK}）`
              : `気配が満ちた — ${e.v} 体が ${Math.ceil(s.swarm.timer / 10)} 秒後に${denName(s.swarm.den)}の巣穴から`,
            e.s === 'called' ? '#ff9a6a' : '#ff6b5a',
            'warn',
            now,
            at,
          );
          this.shake.add(0.2);
          break;
        case 'swarm':
          this.banners.push(`群れが来た！ ${e.v} 体 — 光の輪で迎えろ`, '#ff3a3a', 'swarm', now, at);
          this.shake.add(0.4);
          break;
        case 'swarmEnd':
          this.banners.push(`凌いだ！ ${denName(s.swarm.den)}の巣穴に琥珀 ${e.v} 個（¥${s.swarm.amberVal}）— 静けさ ${TUNE.hushTicks / 10} 秒の間だけ`, '#ffc060', 'swarmEnd', now, at);
          this.shake.add(0.3);
          break;
        case 'amber':
          this.parts.emit(x, y, { count: 10, colors: ['#ffd070', '#ff9a30', '#fff3c0'], speed: [30, 120], life: [0.5, 1.1], size: [2, 4], shape: 'spark', drag: 2 });
          this.flash.hit(`t${e.x},${e.y}`, now, 400);
          break;
        case 'hushEnd':
          if ((e.v ?? 0) > 0) this.banners.push(`静けさが終わった — 琥珀 ${e.v} 個が土に戻った`, '#c8a070', 'hushEnd', now, at);
          break;
        case 'retreat':
          this.banners.push('群れは引き上げた（凌ぎきれず、琥珀は出ない）', '#c8a070', 'retreat', now, at);
          break;
        case 'down':
          this.banners.push(`倒れた… 焚き火の ${Math.round(leftOf(s.hazard) * 100)}% だけ（${Math.round(s.metrics.score)} 点）`, '#ff4a4a', 'end', now, at);
          this.shake.add(0.6);
          break;
        case 'dawn':
          this.banners.push(`夜明け！ ¥${Math.round(s.stash + bagValue(s))} × ${multOf(s.hazard).toFixed(2)} = ${Math.round(s.metrics.score)} 点`, '#ffe27a', 'end', now, at);
          break;
        case 'cant':
          if (e.s === 'money') this.floats.addMerge(x, y - 16, 'お金が足りない（焚き火の預け金から払う）', '#ffb0a0', 12, 1);
          else if (e.s === 'nocrys') this.floats.addMerge(x, y - 16, '採り機は硬い結晶の隣に', '#9ef', 12, 1);
          else if (e.s === 'horn') this.floats.addMerge(x, y - 16, `角笛は静かな時・気配 ${TUNE.hornMin} から`, '#ffb0a0', 12, 1);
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
    ctx.fillStyle = '#0a0c0a';
    ctx.fillRect(0, 0, this.W, this.H);
    const sh = this.shake.offset(now, 9);
    ctx.save();
    ctx.translate(sh.x, HUD + sh.y);
    this.drawBoard(s, now);
    ctx.restore();
    this.drawHud(s);
    this.drawCard(s, now);
    this.drawLegendBar();
    this.drawBanner(now, s);
    if (this.showHazardCard) this.drawHazardCard(s);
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
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const t = grid[i];
        const px = x * TS;
        const py = y * TS;
        tileGrass(ctx, px, py, TS, x, y);
        switch (t) {
          case T.TREE:
            drawTree(ctx, px, py, TS, x, y, Math.sin(now / 900 + x * 0.7 + y) * 0.5, 0, 0);
            break;
          case T.ROCK:
            drawSmallRock(ctx, px, py, TS, x, y, 0);
            break;
          case T.ORE:
            tileOre(ctx, px, py, TS, x, y, '#e6eef8');
            break;
          case T.CRYS:
            drawCrystal(ctx, px, py, TS, now / 1000 + x, 0);
            break;
          case T.AMBER:
            tileAmber(ctx, px, py, TS, x, y, now);
            break;
          case T.DEN: {
            const di = s.dens.findIndex((d) => d.x === x && d.y === y);
            const w = s.swarm.phase === 'warn' && s.swarm.den === di ? 1 - s.swarm.timer / (s.swarm.called ? TUNE.hornWarn : TUNE.warnTicks) : 0;
            tileNestHole(ctx, px, py, TS, w, now);
            break;
          }
        }
        const d = s.dmg[i];
        if (d > 0 && (t === T.ORE || t === T.AMBER)) drawCracks(ctx, px, py, TS, clamp01(d / (t === T.ORE ? TUNE.hpOre : TUNE.hpAmber)), x, y);
        const f = this.flash.level(`t${x},${y}`, now, 110);
        if (f > 0) {
          ctx.fillStyle = `rgba(255,255,255,${0.35 * f})`;
          ctx.fillRect(px, py, TS, TS);
        }
      }
    // 焚き火
    const fx = s.fire.x * TS + TS / 2;
    const fy = s.fire.y * TS + TS / 2;
    drawCampfire(ctx, fx, fy + TS * 0.2, TS * 1.1, now, 0.9);
    ctx.fillStyle = '#ffe27a';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`焚き火 ¥${Math.round(s.stash)}`, fx, fy - TS * 0.75);
    // 灯・採り機
    for (const l of s.lamps) {
      drawCaveLamp(ctx, l.x * TS, l.y * TS, TS, l.hp / TUNE.lampHp, now, this.flash.level(`s${l.x},${l.y}`, now, 120));
      if (l.hp < TUNE.lampHp) this.bar(l.x * TS + TS / 2, l.y * TS + 2, l.hp / TUNE.lampHp, '#ffd070');
    }
    for (const h of s.harvs) {
      const aim = h.tx >= 0 ? Math.atan2(h.ty - h.y, h.tx - h.x) : 0;
      drawDrill(ctx, h.x * TS, h.y * TS, TS, aim, h.on ? now / 60 : 0, h.on, h.prog / TUNE.harvEvery);
      if (h.hp < TUNE.harvHp) this.bar(h.x * TS + TS / 2, h.y * TS + 2, h.hp / TUNE.harvHp, '#9ef');
      if (!h.on && h.tx >= 0) {
        ctx.fillStyle = '#ff9a8a';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('暗くて止まっている', h.x * TS + TS / 2, h.y * TS + TS + 10);
      }
    }
    // 怪物
    const keys: (number | string)[] = [];
    for (const m of s.mons) {
      keys.push(m.id);
      const ip = this.interp.get(m.id, m.x, m.y, now);
      const cx = ip.x * TS + TS / 2;
      const cy = ip.y * TS + TS / 2;
      const fl = this.flash.level(`m${m.x},${m.y}`, now, 120);
      if (m.kind === 'lurk') {
        drawLurkHand(ctx, cx, cy, TS, m.flee > 0 ? clamp01(m.flee / TUNE.lurkFlee) : 1, m.flee > 0 ? 1 : 0, now / 1000, fl);
        continue;
      }
      const size = m.kind === 'brute' ? TS * 1.15 : m.stray ? TS * 0.7 : TS * 0.85;
      drawShadow(ctx, cx, cy + TS * 0.42, size * 0.5);
      const adj = Math.abs(m.x - s.player.x) + Math.abs(m.y - s.player.y) <= 1;
      if (m.stray && m.flee > 0) {
        // 予告が出て巣へ帰るはぐれ虫: 薄く、頭の上に「↩」
        ctx.save();
        ctx.globalAlpha = 0.45;
        drawEnemy(ctx, cx, cy - TS * 0.1, size, 'runner', '#a07a3a', m.face, { bob: ip.moving ? ip.walk : 0 });
        ctx.fillStyle = '#ffd070';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('↩', cx, cy - size * 0.75);
        ctx.restore();
        continue;
      }
      if (m.stray) {
        // 前触れのはぐれ虫: 小さく黄土色、頭の上に「!」がゆれる（群れの先触れ＝気配が高い印）
        ctx.save();
        ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(now / 260 + m.id));
        ctx.fillStyle = '#ffd070';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('!', cx, cy - size * 0.75);
        ctx.restore();
      }
      drawEnemy(ctx, cx, cy - TS * 0.1, size, m.kind === 'brute' ? 'brute' : 'runner', m.kind === 'brute' ? '#7a3a5a' : m.stray ? '#a07a3a' : '#a04a7a', m.face, {
        bob: ip.moving ? ip.walk : (now / 900) % 1,
        flash: fl,
        lunge: adj ? 0.5 + 0.5 * Math.sin(now / 80) : 0,
      });
      if (s.lit[m.y * W + m.x] > 0 && Math.random() < 0.35) {
        // 光の中で焼けている（粒子は 3 フレームに 1 回ほど＝fps のため）
        this.parts.emit(cx, cy - 6, { count: 1, colors: ['#ffb040', '#ff6020'], speed: [5, 25], life: [0.3, 0.5], size: [2, 3], gravity: -80 });
      }
      if (m.hp < m.maxHp) this.bar(cx, cy - size * 0.62, m.hp / m.maxHp, '#f6a');
    }
    // 自分
    const p = s.player;
    keys.push('p');
    this.interp.keep(keys);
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
      body: '#3a7bd5',
    });
    const hk = clamp01((now - this.hornT) / 900);
    if (hk < 1) drawHorn(ctx, pcx + TS * 0.55, pcy - TS * 0.7, TS * 0.8, hk, true);
    // 光の幕
    const spots = [
      { x: pcx, y: pcy, r: TS * 1.8, power: 0.75, flicker: 0.05 },
      { x: fx, y: fy, r: TUNE.fireR * TS * 1.25, power: 1, flicker: 0.08 },
    ];
    for (const l of s.lamps) spots.push({ x: l.x * TS + TS / 2, y: l.y * TS + TS / 2, r: TUNE.lampR * TS * 1.25, power: 1, flicker: 0.06 });
    for (const h of s.harvs) if (h.on) spots.push({ x: h.x * TS + TS / 2, y: h.y * TS + TS / 2, r: TS * 0.9, power: 0.5, flicker: 0.2 });
    const dawnK = clamp01((s.tick - (TUNE.endTick - 600)) / 600);
    this.light.draw(ctx, 0, 0, W * TS, H * TS, 0.86 - 0.4 * dawnK, '#04050c', spots, now);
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
    // 闇の中でも見える物: 怪物の目・鉱石と結晶と琥珀のきらめき・巣穴の予告
    for (const m of s.mons) {
      if (m.kind === 'lurk') continue;
      const ip2 = this.interp.get(m.id, m.x, m.y, now);
      const cx = ip2.x * TS + TS / 2 + m.face * 4;
      const cy = ip2.y * TS + TS / 2 - 6;
      ctx.fillStyle = m.swarm ? '#ff4030' : '#ffb030';
      ctx.beginPath();
      ctx.arc(cx - 3, cy, 2, 0, Math.PI * 2);
      ctx.arc(cx + 3, cy, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < grid.length; i++) {
      const t = grid[i];
      if ((t !== T.ORE && t !== T.CRYS && t !== T.AMBER) || s.lit[i]) continue;
      const col = t === T.ORE ? '230,238,248' : t === T.CRYS ? '94,240,255' : '255,176,64';
      ctx.fillStyle = `rgba(${col},${0.2 + 0.1 * Math.sin(now / 500 + i)})`;
      ctx.fillRect((i % W) * TS + TS * 0.38, ((i / W) | 0) * TS + TS * 0.38, TS * 0.24, TS * 0.24);
    }
    if (s.swarm.phase === 'warn' || s.swarm.phase === 'fight') {
      const d = s.dens[s.swarm.den];
      const cx = d.x * TS + TS / 2;
      const cy = d.y * TS + TS / 2;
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
      const ty = cy < TS * 2 ? cy + TS * 1.4 : cy - TS * 1.0;
      const left = s.mons.filter((m) => m.swarm && m.flee <= 0).length + s.swarm.left;
      ctx.fillText(s.swarm.phase === 'warn' ? `${s.swarm.n} 体 · ${Math.ceil(s.swarm.timer / 10)} 秒` : `残り ${left}`, tx, ty);
      if (s.swarm.phase === 'warn') {
        const ang = Math.atan2(d.y - p.y, d.x - p.x);
        drawGuideArrow(ctx, pcx + Math.cos(ang) * TS * 1.2, pcy + Math.sin(ang) * TS * 1.2, ang, 11, now, '#ff6b5a');
      }
    }
    if (s.swarm.phase === 'hush') {
      // 琥珀への矢印と静けさの残り
      const d = s.dens[s.swarm.den];
      const ang = Math.atan2(d.y - p.y, d.x - p.x);
      if (s.grid.some((t) => t === T.AMBER) && Math.hypot(d.x - p.x, d.y - p.y) > 3) drawGuideArrow(ctx, pcx + Math.cos(ang) * TS * 1.2, pcy + Math.sin(ang) * TS * 1.2, ang, 11, now, '#ffc060');
    }
    // 自分の印（暗くても分かる）
    ctx.strokeStyle = 'rgba(255,230,150,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(pcx, pcy + TS * 0.46, TS * 0.4, TS * 0.12, 0, 0, Math.PI * 2);
    ctx.stroke();
    // 暗さの輪（闇の手が来るまで）
    if (p.dark > 20) {
      ctx.strokeStyle = `rgba(154,216,255,${0.3 + 0.5 * (p.dark / TUNE.darkMax)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(pcx, pcy, TS * 0.7, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * p.dark) / TUNE.darkMax);
      ctx.stroke();
    }
    this.parts.draw(ctx, 0, 0);
    this.floats.draw(ctx, 0, 0);
  }

  private bar(cx: number, y: number, k: number, col: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(cx - 10, y, 20, 3);
    ctx.fillStyle = col;
    ctx.fillRect(cx - 10, y, 20 * clamp01(k), 3);
  }

  private drawHud(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    const m = s.metrics;
    ctx.fillStyle = '#11140f';
    ctx.fillRect(0, 0, this.W, HUD);
    ctx.textAlign = 'left';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#ffe27a';
    ctx.fillText(`${tm(s.tick)} / ${tm(TUNE.endTick)} 夜明け`, 12, 24);
    ctx.fillStyle = '#ddd';
    ctx.fillText(`危険度 ${s.hazard} ×${multOf(s.hazard).toFixed(2)}　焚き火 ¥${Math.round(s.stash)}　袋 ¥${bagValue(s)}（${p.bag.length}/${TUNE.bagCap}）`, 190, 24);
    // HP
    ctx.fillStyle = '#333';
    ctx.fillRect(this.W - 190, 10, 170, 16);
    ctx.fillStyle = p.hp / p.maxHp > 0.4 ? '#6c6' : '#e55';
    ctx.fillRect(this.W - 190, 10, (170 * Math.max(0, p.hp)) / p.maxHp, 16);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`HP ${Math.ceil(p.hp)}/${p.maxHp}`, this.W - 180, 23);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#bbb';
    const darkTxt = s.lit[p.y * s.W + p.x] ? '光の中（虫は遅く焼ける・叩く 2 倍）' : `暗い！ 掘るのが遅い・闇の手まで ${Math.max(0, Math.ceil((TUNE.darkMax - p.dark) / 10))} 秒`;
    ctx.fillText(`灯 ${s.lamps.length}　採り機 ${s.harvs.length}（結晶 ¥${m.crysYen}）　琥珀 ¥${m.amberYen}　奪われた ¥${m.stolen}　${darkTxt}`, 12, 50);
  }

  /** 盤面の下の大きなカード: 角笛の見積もり／群れの今 */
  private drawCard(s: GameState, now: number): void {
    const ctx = this.ctx;
    const y0 = HUD + TUNE.H * TS;
    const w = s.swarm;
    ctx.fillStyle = '#1a1410';
    ctx.fillRect(0, y0, this.W, CARD);
    // 気配のゲージ
    const gx = 60;
    const gw = 220;
    ctx.fillStyle = '#333';
    ctx.fillRect(gx, y0 + 12, gw, 14);
    ctx.fillStyle = w.noise >= 85 ? '#ff5a4a' : '#c07a5a';
    ctx.fillRect(gx, y0 + 12, (gw * Math.min(100, w.noise)) / 100, 14);
    ctx.strokeStyle = '#ffd070';
    ctx.beginPath();
    ctx.moveTo(gx + (gw * TUNE.hornMin) / 100, y0 + 8);
    ctx.lineTo(gx + (gw * TUNE.hornMin) / 100, y0 + 30);
    ctx.stroke();
    if (TUNE.strayAt < 100) {
      // ここからはぐれ虫（前触れ）
      const sx = gx + (gw * TUNE.strayAt) / 100;
      ctx.strokeStyle = '#ff7a5a';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, y0 + 8);
      ctx.lineTo(sx, y0 + 30);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#ddd';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`気配 ${Math.floor(w.noise)}/100`, gx, y0 + 44);
    const f = hornForecast(s);
    drawHorn(ctx, 30, y0 + 22, 30, 0, f.ok);
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'left';
    let msg = '';
    let col = '#ddd';
    if (w.phase === 'calm') {
      if (f.ok) {
        const pl = s.lit[s.player.y * s.W + s.player.x];
        const place = pl === 2 ? '焚き火 ✓' : pl === 1 ? '灯の輪' : '暗い ✗';
        const sAll = s.mons.filter((m) => m.stray && m.hp > 0 && m.flee <= 0).length;
        const strayTxt = w.noise >= TUNE.strayAt ? `はぐれ虫 ${strayNear(s)} 匹が近くに（全部で ${sAll}・予告で巣へ帰る）` : `気配 ${TUNE.strayAt} からはぐれ虫`;
        msg = `H 今呼ぶと ${f.n} 体が ${f.secs} 秒で${denName(f.den)}の巣穴から・琥珀 ${amberCount(f.n)}個×¥${f.val}＝¥${f.yen}［ここ: ${place}］／待つほど琥珀が高い・${strayTxt}・満ちると ${f.autoN} 体（巣穴不明・¥${f.autoVal}/個）`;
        col = '#ffcf9a';
      } else msg = `角笛は気配 ${TUNE.hornMin} から（あと ${Math.ceil(TUNE.hornMin - w.noise)}）／待つほど琥珀は高く、気配 ${TUNE.strayAt} からはぐれ虫・100 で ${f.autoN} 体が勝手に来る`;
    } else if (w.phase === 'warn') {
      msg = `${w.called ? '呼んだ群れ' : '勝手に来る群れ'} ${w.n} 体が ${Math.ceil(w.timer / 10)} 秒後に${denName(w.den)}の巣穴から — 灯の輪か焚き火で迎えろ`;
      col = '#ff8a7a';
    } else if (w.phase === 'fight') {
      msg = `群れと戦い中 残り ${s.mons.filter((m) => m.swarm && m.flee <= 0).length + w.left} 体 — 凌げば${denName(w.den)}の巣穴に琥珀 ${amberCount(w.n)} 個（¥${amberValue(w.called, w.heat)}）`;
      col = '#ff6b5a';
    } else {
      const n = s.grid.filter((t) => t === T.AMBER).length;
      msg = `静けさ ${Math.ceil(w.timer / 10)} 秒 — ${denName(w.den)}の巣穴の琥珀 ${n} 個（¥${w.amberVal}）を拾え。終わると土に戻る`;
      col = '#ffc060';
      const pu = 0.5 + 0.5 * Math.sin(now / 200);
      ctx.fillStyle = `rgba(255,192,96,${0.08 + 0.08 * pu})`;
      ctx.fillRect(0, y0, this.W, CARD);
    }
    ctx.fillStyle = col;
    ctx.save();
    ctx.beginPath();
    ctx.rect(300, y0, this.W - 304, CARD);
    ctx.clip();
    const words = msg;
    if (ctx.measureText(words).width > this.W - 310) {
      ctx.font = 'bold 15px sans-serif';
      const cut = words.indexOf('／');
      if (cut > 0) {
        ctx.fillText(words.slice(0, cut).trim(), 300, y0 + 24);
        ctx.fillText(words.slice(cut + 1).trim(), 300, y0 + 46);
      } else ctx.fillText(words, 300, y0 + 34);
    } else ctx.fillText(words, 300, y0 + 34);
    ctx.restore();
  }

  private drawLegendBar(): void {
    const ctx = this.ctx;
    const y0 = HUD + TUNE.H * TS + CARD;
    ctx.fillStyle = '#0e100c';
    ctx.fillRect(0, y0, this.W, LEG);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, y, sz) => drawPlayer(c, x + sz / 2, y + sz / 2, sz, { tool: 'pick', lamp: true, body: '#3a7bd5' }) },
      { label: '群れの虫', draw: (c, x, y, sz) => drawEnemy(c, x + sz / 2, y + sz / 2, sz * 0.9, 'runner', '#a04a7a', 1) },
      { label: '大きい虫', draw: (c, x, y, sz) => drawEnemy(c, x + sz / 2, y + sz / 2, sz, 'brute', '#7a3a5a', 1) },
      { label: `はぐれ虫（気配 ${TUNE.strayAt}〜）`, draw: (c, x, y, sz) => drawEnemy(c, x + sz / 2, y + sz / 2, sz * 0.75, 'runner', '#a07a3a', 1) },
      { label: '闇の手（袋を奪う）', draw: (c, x, y, sz) => drawLurkHand(c, x + sz / 2, y + sz / 2, sz) },
      { label: '木', draw: (c, x, y, sz) => (tileGrass(c, x, y, sz, 0, 0), drawTree(c, x, y, sz, 0, 0)) },
      { label: '岩', draw: (c, x, y, sz) => (tileGrass(c, x, y, sz, 0, 0), drawSmallRock(c, x, y, sz, 0, 0)) },
      { label: `銀 ¥${TUNE.valOre}`, draw: (c, x, y, sz) => tileOre(c, x, y, sz, 0, 0, '#e6eef8') },
      { label: `硬い結晶 ¥${TUNE.valCrys}（採り機だけ）`, draw: (c, x, y, sz) => (tileGrass(c, x, y, sz, 0, 0), drawCrystal(c, x, y, sz)) },
      { label: `琥珀 ¥${amberValue(true, TUNE.hornMin)}〜${amberValue(true, 100)}（呼んだ時の気配に比例）`, draw: (c, x, y, sz) => tileAmber(c, x, y, sz, 0, 0) },
      { label: '巣穴', draw: (c, x, y, sz) => tileNestHole(c, x, y, sz) },
      { label: '焚き火（預ける）', draw: (c, x, y, sz) => drawCampfire(c, x + sz / 2, y + sz / 2, sz, 0, 0.8) },
      { label: `灯 ¥${TUNE.lampCost}（虫が遅く焼ける・闇の手を防ぐ・叩く2倍）`, draw: (c, x, y, sz) => drawCaveLamp(c, x, y, sz, 1) },
      { label: `採り機 ¥${TUNE.harvCost}`, draw: (c, x, y, sz) => drawDrill(c, x, y, sz, 0, 0, true) },
    ];
    drawLegend(ctx, 10, y0 + 6, 20, items, this.W - 20);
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
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    const text = b.b.text + (b.b.n > 1 ? ` ×${b.b.n}` : '');
    const w = Math.min(this.W - 10, ctx.measureText(text).width + 40);
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(this.W / 2 - w / 2, y - 26 * Math.min(1, a), w, 40);
    ctx.fillStyle = b.b.color;
    ctx.fillText(text, this.W / 2, y + 2, this.W - 30);
    ctx.restore();
  }

  /** ラン前の危険度のカード（1〜4 で選び、Enter・動くキーで出発） */
  private drawHazardCard(s: GameState): void {
    const ctx = this.ctx;
    const cw = 660;
    const ch = 250;
    const x0 = (this.W - cw) / 2;
    const y0 = HUD + 120;
    ctx.save();
    ctx.fillStyle = 'rgba(8,10,8,0.92)';
    ctx.fillRect(x0, y0, cw, ch);
    ctx.strokeStyle = '#ffd070';
    ctx.strokeRect(x0, y0, cw, ch);
    ctx.fillStyle = '#ffe27a';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('今夜の危険度を選ぶ（1〜4）', this.W / 2, y0 + 32);
    for (let h = 1; h <= 4; h++) {
      const bx = x0 + 20 + (h - 1) * 158;
      const by = y0 + 52;
      ctx.fillStyle = s.hazard === h ? '#4a3a1a' : '#1e1e1a';
      ctx.fillRect(bx, by, 146, 130);
      ctx.strokeStyle = s.hazard === h ? '#ffd070' : '#555';
      ctx.strokeRect(bx, by, 146, 130);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`${h} ${HAZ_NAME[h]}${s.hazard === h ? ' ✓' : ''}`, bx + 73, by + 24);
      ctx.font = 'bold 22px sans-serif';
      ctx.fillStyle = '#ffe27a';
      ctx.fillText(`×${HAZ.mult[h - 1].toFixed(2)}`, bx + 73, by + 56);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#ccc';
      ctx.fillText(`群れ ×${HAZ.size[h - 1]}・噛む ×${HAZ.bite[h - 1]}`, bx + 73, by + 82);
      ctx.fillText(`気配 ×${HAZ.noise[h - 1]}`, bx + 73, by + 100);
      ctx.fillText(`倒れると ${Math.round(HAZ.left[h - 1] * 100)}% だけ残る`, bx + 73, by + 118);
    }
    ctx.fillStyle = '#ddd';
    ctx.font = '14px sans-serif';
    ctx.fillText('Enter か 動くキーで出発', this.W / 2, y0 + ch - 20);
    ctx.restore();
  }
}
