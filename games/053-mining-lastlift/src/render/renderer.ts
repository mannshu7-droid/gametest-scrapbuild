/**
 * 053-mining-lastlift の描画（横から見た地下）。core の state を読むだけで、規則には触らない。
 * 毎フレーム描く（startLoop）。位置の補間・掘る振り・破片と土煙・鉱石のきらめきと飛ぶかけら・
 * ベルトの流れ・ドリルの回る刃・巻き上げ機の滑車と籠・「+¥n」・画面の揺れ・深さの暗がりとランプ・節目の帯。
 */
import { TUNE, beltTicksOf } from '../core/game';
import { Planner, entryLoad, laneDrills, type Hint } from '../core/plan';
import { DX, DY, T, type GameState } from '../core/types';
import { Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, glowFrame, hereMarker, type LightSpot } from './juice';
import {
  drawBelt,
  drawDrill,
  drawHeadframe,
  drawLegend,
  drawLiftCage,
  drawOreChunk,
  drawPlayer,
  drawSack,
  drawShadow,
  tileDirt,
  tileOre,
  tileRock,
  tileShaft,
  tileTunnel,
  type LegendItem,
} from './sprites';

export const S = 32;
const SKY = 2; // 地上の上に見せる空の行
const HUD_H = 70;
const LEG_H = 62;
export const GEM = ['#e3874a', '#bfe6ff', '#ffd23a'];
const GEM_NAME = ['銅', '銀', '金'];
const ROCK = { dirt: '#8a5a35', stone: '#7a7a7a', hard: '#4b4e5c' };

interface Flyer {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t0: number;
  dur: number;
  gem: string;
}

interface Banner {
  text: string;
  color: string;
  t0: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  readonly W = 960;
  readonly H = 720;
  private interp = new Interp(200, 2.5);
  private itemInterp = new Interp(TUNE.beltTicks * 100, 1.5);
  private itemLv = 1;
  private entryTags: { y: number; load: number }[] = [];
  private cam = new SmoothValue(8, 400);
  private particles = new Particles(700);
  private floaters = new Floaters();
  private shake = new Shake();
  private light = new Light(0.5);
  private flyers: Flyer[] = [];
  private banners: Banner[] = [];
  private swingUntil = 0;
  private lastDigNow = 0;
  private liftSpin = 0;
  private cageY = 1;
  private cageDir = 1;
  private hint: Hint = { text: '', x: -1, y: -1 };
  private hintTick = -99;
  private deny = { text: '', until: 0 };
  /** 右下の流れの表（1分の運び上げ） */
  showHint = true;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = this.W;
    canvas.height = this.H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.interp = new Interp(200, 2.5);
    this.itemInterp = new Interp(TUNE.beltTicks * 100, 1.5);
    this.itemLv = 1;
    this.cam = new SmoothValue(8, 400);
    this.particles = new Particles(700);
    this.floaters = new Floaters();
    this.flyers = [];
    this.banners = [];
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
          break;
        }
        case 'ore': {
          const gem = GEM[s.tier[e.y * s.W + e.x]] ?? GEM[0];
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          this.particles.emit(cx, cy, { count: e.by === 'hand' ? 5 : 2, colors: [gem, '#ffffff'], speed: [30, 110], life: [0.3, 0.6], size: [2, 3], shape: 'spark', gravity: 80 });
          const tx = e.by === 'drill' && e.mx !== undefined ? this.wx(e.mx) + S / 2 : this.wx(s.player.x) + S / 2;
          const ty = e.by === 'drill' && e.my !== undefined ? this.wy(e.my) + S / 2 : this.wy(s.player.y) + S * 0.2;
          if (this.flyers.length < 80) this.flyers.push({ x0: cx, y0: cy, x1: tx, y1: ty, t0: now, dur: 260, gem });
          if (e.by === 'hand') this.floaters.addMerge(cx, cy - 6, '+1', gem, 13, 0.7, 40);
          break;
        }
        case 'deplete': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          const gem = GEM[s.tier[e.y * s.W + e.x]] ?? GEM[0];
          this.particles.emit(cx, cy, { count: 16, colors: [gem, '#fff7c2', '#777'], speed: [60, 200], life: [0.4, 0.9], size: [2, 5], gravity: 400, jitter: 8 });
          this.particles.emit(cx, cy, { count: 1, colors: [gem], speed: [0, 0], life: [0.5, 0.5], size: [S * 0.9, S * 0.9], shape: 'ring' });
          this.shake.add(e.pocketDone ? 0.35 : 0.1);
          if (e.pocketDone) this.floaters.add(cx, cy - 12, '鉱脈を掘り切った!', '#ffd84a', 18, 1.6);
          break;
        }
        case 'deliver': {
          const cx = this.wx(s.shaftX) + S / 2;
          const cy = this.wy(s.player.y) + S / 2;
          this.floaters.add(cx + 14, cy - 10, `縦坑へ +${e.n}`, '#8cff9a', 16, 1.1);
          this.particles.emit(cx, cy, { count: 10, colors: ['#ffd84a', '#ffb347'], speed: [40, 140], life: [0.3, 0.7], size: [2, 4], gravity: 300 });
          break;
        }
        case 'up': {
          const cx = this.wx(s.shaftX) + S / 2;
          const gy = this.wy(1);
          const gem = GEM[e.tier] ?? GEM[0];
          this.floaters.addMerge(cx + 30, gy - S * 2.2, `+¥${e.n}`, e.tier === 2 ? '#ffd84a' : e.tier === 1 ? '#cfeeff' : '#f0a070', 15 + e.tier * 2, 0.9, 60);
          this.particles.emit(cx, gy - S * 0.4, { count: 1 + e.tier, colors: [gem, '#fff1a8'], speed: [60, 140], angle: -Math.PI / 2, spread: 0.8, life: [0.4, 0.8], size: [3, 4], shape: 'circle', gravity: 500 });
          this.liftSpin += 0.9;
          break;
        }
        case 'place': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          if (e.kind === 'drill') {
            this.particles.emit(cx, cy, { count: 12, colors: ['#f0b429', '#a0a0a0'], speed: [60, 160], life: [0.3, 0.7], size: [2, 4], gravity: 300 });
            this.particles.emit(cx, cy, { count: 1, colors: ['#ffd84a'], speed: [0, 0], life: [0.4, 0.4], size: [S, S], shape: 'ring' });
            this.floaters.add(cx, cy - 16, `ドリル -¥${e.cost}`, '#ffb36b', 15, 1.1);
            this.shake.add(0.15);
          } else {
            this.particles.emit(cx, cy, { count: 3, colors: ['#f2c14e', '#666'], speed: [20, 60], life: [0.2, 0.4], size: [2, 3] });
            this.floaters.addMerge(cx, cy - 12, 'ベルト', '#f2c14e', 12, 0.8, 90);
          }
          break;
        }
        case 'remove': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          this.floaters.add(cx, cy - 14, `片付け +¥${e.refund}`, '#8cff9a', 15, 1.1);
          this.particles.emit(cx, cy, { count: 10, colors: ['#ccc', '#f0b429'], speed: [40, 120], life: [0.3, 0.6], size: [2, 4], gravity: 300 });
          break;
        }
        case 'pickup': {
          const cx = this.wx(e.x) + S / 2;
          const cy = this.wy(e.y) + S / 2;
          this.floaters.add(cx, cy - 18, `拾った +${e.n}`, '#8cff9a', 15, 1);
          break;
        }
        case 'upgrade': {
          this.shake.add(0.3);
          const col = e.what === 'belt' ? '#f2c14e' : e.what === 'drill' ? '#ffd84a' : '#7fd6ff';
          if (e.what !== 'lift') {
            // ベルト・刃: 全部の機械がいっせいに光る
            for (const m of s.machines) {
              if ((e.what === 'belt') !== (m.kind === 'belt')) continue;
              this.particles.emit(this.wx(m.x) + S / 2, this.wy(m.y) + S / 2, { count: 3, colors: [col, '#ffffff'], speed: [30, 90], life: [0.3, 0.6], size: [2, 3], shape: 'spark' });
            }
          }
          this.particles.emit(this.wx(s.shaftX) + S / 2, this.wy(0), { count: 24, colors: ['#7fd6ff', '#ffffff', '#ffd84a'], speed: [80, 260], life: [0.5, 1], size: [2, 5], gravity: 300 });
          break;
        }
        case 'deny':
          this.deny = { text: e.why, until: now + 1400 };
          break;
        case 'banner':
          this.banners.push({ text: e.text, color: e.color ?? '#fff', t0: now });
          if (this.banners.length > 3) this.banners.shift();
          break;
      }
    }
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    this.particles.update(dt);
    this.floaters.update(dt);
    this.shake.update(dt);
    if (s.tick - this.hintTick >= 5 || s.tick < this.hintTick) {
      this.hint = this.showHint && !s.over ? Planner.hintFor(s) : { text: '', x: -1, y: -1 };
      this.hintTick = s.tick;
    }
    ctx.fillStyle = '#0d0b0a';
    ctx.fillRect(0, 0, this.W, this.H);

    // カメラ（縦だけ追う）
    const p = s.player;
    const pp = this.interp.get('p', p.x, p.y, now);
    const viewH = this.H - HUD_H - LEG_H;
    const worldH = (s.H + SKY) * S;
    const target = Math.max(0, Math.min(worldH - viewH, this.wy(pp.y) + S / 2 - viewH * 0.45));
    const camY = this.cam.update(target, dt);
    const camX = 0;
    const sh = this.shake.offset(now, 8);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, this.W, viewH);
    ctx.clip();
    ctx.translate(sh.x, HUD_H + sh.y);
    this.drawWorld(s, camX, camY, viewH, pp, now);
    ctx.restore();

    this.drawMinuteGraph(s);
    this.drawHud(s, now);
    this.drawLegendBar(s);
    this.drawBanners(now);
    if (s.over) this.drawResult(s);
  }

  private drawWorld(s: GameState, camX: number, camY: number, viewH: number, pp: { x: number; y: number; walk: number; moving: boolean; face: number }, now: number): void {
    const ctx = this.ctx;
    const y0 = Math.max(-SKY, Math.floor(camY / S) - SKY);
    const y1 = Math.min(s.H - 1, Math.ceil((camY + viewH) / S) - SKY);
    // 空
    const skyBottom = this.wy(1) - camY;
    if (skyBottom > 0) {
      const g = ctx.createLinearGradient(0, -camY, 0, skyBottom);
      g.addColorStop(0, '#5aa6e0');
      g.addColorStop(1, '#c9e6f5');
      ctx.fillStyle = g;
      ctx.fillRect(0, -camY, this.W, skyBottom + camY);
      // 遠くの山
      ctx.fillStyle = '#7fa38a';
      ctx.beginPath();
      ctx.moveTo(0, skyBottom);
      for (let x = 0; x <= this.W; x += 40) ctx.lineTo(x, skyBottom - S * 0.9 - Math.sin(x * 0.013) * S * 0.5 - Math.sin(x * 0.041) * S * 0.2);
      ctx.lineTo(this.W, skyBottom);
      ctx.fill();
    }
    // タイル
    for (let y = Math.max(0, y0); y <= y1; y++)
      for (let x = 0; x < s.W; x++) {
        const i = y * s.W + x;
        const t = s.tiles[i];
        const sx = this.wx(x) - camX;
        const sy = this.wy(y) - camY;
        if (t === T.AIR) continue;
        if (t === T.DIRT) tileDirt(ctx, sx, sy, S, x, y);
        else if (t === T.STONE) tileRock(ctx, sx, sy, S, x, y, ROCK.stone);
        else if (t === T.HARD) tileRock(ctx, sx, sy, S, x, y, ROCK.hard);
        else if (t === T.ORE) {
          tileOre(ctx, sx, sy, S, x, y, GEM[s.tier[i]]);
          // 残りの数
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(sx + S - 14, sy + S - 11, 13, 10);
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(String(s.ore[i]), sx + S - 2, sy + S - 3);
          ctx.textAlign = 'left';
        } else if (t === T.SHAFT) tileShaft(ctx, sx, sy, S, y);
        else if (t === T.TUN) {
          const up = y > 1 && (s.tiles[i - s.W] === T.TUN);
          const dn = y < s.H - 1 && s.tiles[i + s.W] === T.TUN;
          tileTunnel(ctx, sx, sy, S, x, y, up || dn, !up && x % 3 === 0);
        }
        // 掘りかけのひび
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
    // 地面の草の縁（地上の行の下）
    const gy = this.wy(1) - camY;
    if (gy > -S && gy < viewH + S) {
      for (let x = 0; x < s.W; x++) {
        if (s.tiles[s.W + x] === T.TUN || s.tiles[s.W + x] === T.SHAFT) continue;
        ctx.fillStyle = '#4f8a3a';
        ctx.fillRect(this.wx(x) - camX, gy - 3, S, 6);
        ctx.fillStyle = '#6fb04a';
        for (let k = 0; k < 4; k++) ctx.fillRect(this.wx(x) - camX + k * 8 + 2, gy - 6, 2, 4);
      }
    }
    // 次の1つ（点線の枠）
    if (this.hint.x >= 0 && !s.over) {
      const hx = this.wx(this.hint.x) - camX;
      const hy = this.wy(this.hint.y) - camY;
      glowFrame(ctx, hx + 1, hy + 1, S - 2, S - 2, '#7fd6ff', 0.5 + 0.5 * Math.sin(now / 260), true);
      // v3: ベルトを敷く道を点線で（別の入口へは黄緑、流れる向きに点が動く）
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
        ctx.setLineDash([]);
        if (this.hint.fresh) {
          // 札は置き場所の下に（縦坑の口は運び上げの数字と重なるため）
          const lx = hx + S / 2;
          const ly = hy + S + 18;
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(8,14,22,0.75)';
          ctx.fillRect(lx - 44, ly - 16, 88, 16);
          ctx.fillStyle = '#b4ff8a';
          ctx.fillText('→新しい入口へ', lx, ly - 4);
          ctx.textAlign = 'left';
        }
        ctx.restore();
      }
    }
    // ベルト（下）→ ドリル
    const bt = beltTicksOf(s.beltLv);
    if (this.itemLv !== s.beltLv) {
      this.itemLv = s.beltLv;
      this.itemInterp = new Interp(bt * 100, 1.5);
    }
    const beltPh = now / (bt * 100 * 2);
    const keepItems: number[] = [];
    for (const m of s.machines) {
      if (m.kind !== 'belt') continue;
      const sx = this.wx(m.x) - camX;
      const sy = this.wy(m.y) - camY;
      if (sy < -S || sy > viewH + S) continue;
      drawBelt(ctx, sx, sy, S, m.dir, m.jam > 0 ? 0 : beltPh, m.jam >= 6 ? clamp01(0.5 + 0.5 * Math.sin(now / 120)) : 0);
    }
    for (const m of s.machines) {
      if (m.kind !== 'belt' || !m.item) continue;
      keepItems.push(m.item.id);
      const ip = this.itemInterp.get(m.item.id, m.x, m.y, now);
      const sx = this.wx(ip.x) - camX + S / 2;
      const sy = this.wy(ip.y) - camY + S / 2;
      if (sy < -S || sy > viewH + S) continue;
      const tr = m.item.tier ?? 0;
      if (tr === 2) {
        // 金は光る（値打ち3）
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
      if (sy < -S * 2 || sy > viewH + S) continue;
      // 狙う鉱石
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
      if (busy && !full && Math.random() < 0.08) this.particles.emit(sx + camX + S * 0.68, sy + camY + S * 0.1, { count: 1, colors: ['rgba(120,120,120,0.5)'], speed: [5, 20], angle: -Math.PI / 2, spread: 0.4, life: [0.6, 1], size: [5, 9], shape: 'smoke', gravity: -30 });
      if (!busy) {
        ctx.fillStyle = '#ffb36b';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('掘り尽くした', sx + S / 2, sy - 2);
        ctx.textAlign = 'left';
      } else if (full) {
        ctx.fillStyle = '#ff6a5a';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('満杯—出口が無い', sx + S / 2, sy - 2);
        ctx.textAlign = 'left';
      }
    }
    // 巻き上げ機の櫓と籠
    const shx = this.wx(s.shaftX) + S / 2 - camX;
    const ground = this.wy(1) - camY;
    const lt = [TUNE.lift1, TUNE.lift2, TUNE.lift3, TUNE.lift4][s.lift.lv - 1];
    if (s.lift.queue > 0) {
      const sp = (S * 10) / lt; // 1秒の上下（px）
      this.cageY += (this.cageDir * sp * (1 / 60)) / S;
      let deepest = 3;
      for (const m of s.machines) if (Math.abs(m.x - s.shaftX) <= 1) deepest = Math.max(deepest, m.y);
      deepest = Math.max(deepest, s.player.x <= s.shaftX + 1 ? s.player.y : 0);
      if (this.cageY > deepest) this.cageDir = -1;
      if (this.cageY < 0.2) this.cageDir = 1;
    }
    drawLiftCage(ctx, this.wx(s.shaftX) - camX, this.wy(this.cageY) - camY, S, clamp01(s.lift.queue / 8), GEM[s.lift.qT[0] ?? 0]);
    // 縦坑への入口ごとの「乗っているドリル/1本の上限」（広げる判断の札）
    if (s.tick % 5 === 0 || !this.entryTags.length) {
      this.entryTags = [...entryLoad(s).entries()].map(([c, load]) => ({ y: Math.floor(c / s.W), load }));
    }
    const cap = laneDrills(s);
    for (const t of this.entryTags) {
      const ty = this.wy(t.y) - camY;
      if (ty < -S || ty > viewH + S) continue;
      const over = t.load >= cap;
      const tx = this.wx(s.shaftX) - camX - S * 1.9;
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
    if (ground > -S * 3 && ground < viewH + S * 3) {
      drawHeadframe(ctx, shx, ground, S, this.liftSpin + (s.lift.queue > 0 ? now / 300 : 0), s.lift.lv);
      // 縦坑の溜まり
      const qk = s.lift.queue / s.lift.cap;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(shx - 40, ground - S * 3.4, 80, 12);
      ctx.fillStyle = qk >= 0.75 ? '#ff5a4a' : '#7fd6ff';
      ctx.fillRect(shx - 39, ground - S * 3.4 + 1, 78 * qk, 10);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`縦坑 ${s.lift.queue}/${s.lift.cap}`, shx, ground - S * 3.4 + 10);
      ctx.textAlign = 'left';
      // 地上の納品小屋
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(shx - S * 1.9, ground - S * 0.8, S * 0.9, S * 0.8);
      ctx.fillStyle = '#c0392b';
      ctx.beginPath();
      ctx.moveTo(shx - S * 2.05, ground - S * 0.8);
      ctx.lineTo(shx - S * 1.45, ground - S * 1.3);
      ctx.lineTo(shx - S * 0.85, ground - S * 0.8);
      ctx.fill();
    }
    // 飛ぶ鉱石
    this.flyers = this.flyers.filter((f) => now - f.t0 < f.dur);
    for (const f of this.flyers) {
      const k = clamp01((now - f.t0) / f.dur);
      const x = f.x0 + (f.x1 - f.x0) * k;
      const y = f.y0 + (f.y1 - f.y0) * k - Math.sin(k * Math.PI) * S * 0.6;
      drawOreChunk(ctx, x - camX, y - camY, S * 0.16, f.gem);
    }
    // プレイヤー
    const px = this.wx(pp.x) + S / 2 - camX;
    const foot = this.wy(pp.y) + S - camY;
    drawShadow(ctx, px, foot - 1, S * 0.5);
    const p = s.player;
    const swing = now < this.swingUntil ? 1 - (this.swingUntil - now) / 160 : 0;
    const face = p.face === 1 ? 1 : p.face === 3 ? -1 : pp.face;
    drawPlayer(ctx, px, foot - S * 0.55, S * 1.05, { face, tool: 'pick', lamp: true, walk: pp.moving ? pp.walk : 0, swing, idle: now, squash: now - this.lastDigNow < 120 ? -0.05 : 0 });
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
      ctx.fillText('ベルトを敷く', px, foot - S * 1.45);
      ctx.textAlign = 'left';
    }
    hereMarker(ctx, px, foot, S, now);
    // 粒子・数字
    this.particles.draw(ctx, camX, camY);
    // 深さの暗がりとランプ
    const depth = clamp01((pp.y - 1) / 9);
    if (depth > 0) {
      const spots: LightSpot[] = [{ x: px, y: foot - S * 0.7, r: S * 4.2, flicker: 0.04 }];
      for (const m of s.machines) if (m.kind === 'drill') spots.push({ x: this.wx(m.x) + S / 2 - camX, y: this.wy(m.y) + S / 2 - camY, r: S * 2, power: 0.75, flicker: 0.08 });
      spots.push({ x: shx, y: this.wy(this.cageY) + S / 2 - camY, r: S * 1.6, power: 0.6 });
      spots.push({ x: this.W / 2, y: ground - S * 2, r: this.W, power: 1 });
      this.light.draw(ctx, 0, 0, this.W, viewH, 0.72 * depth, '#05040a', spots, now);
    }
    this.floaters.draw(ctx, camX, camY);
    // 置けない理由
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

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#15120f';
    ctx.fillRect(0, 0, this.W, HUD_H);
    ctx.strokeStyle = '#3a3027';
    ctx.beginPath();
    ctx.moveTo(0, HUD_H - 0.5);
    ctx.lineTo(this.W, HUD_H - 0.5);
    ctx.stroke();
    const left = Math.max(0, s.limit - s.tick);
    const sec = Math.ceil(left / 10);
    const urgent = left <= 600;
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = urgent ? (Math.floor(now / 300) % 2 ? '#ff6a5a' : '#ffd0c8') : left <= 1800 ? '#ffb36b' : '#ffffff';
    ctx.fillText(`最終便まで ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, 12, 26);
    // 運び上げた（＝ノルマと財布が同じ1本）
    const d = s.lift.delivered;
    const k = d / s.quota;
    const bx = 220;
    const bw = 380;
    ctx.fillStyle = '#2a241e';
    ctx.fillRect(bx, 8, bw, 22);
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    g.addColorStop(0, '#e3874a');
    g.addColorStop(0.5, '#bfe6ff');
    g.addColorStop(1, '#ffd23a');
    ctx.fillStyle = g;
    ctx.fillRect(bx, 8, bw * k, 22);
    ctx.strokeStyle = '#8a7a66';
    ctx.strokeRect(bx + 0.5, 8.5, bw - 1, 21);
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#000';
    ctx.fillText(`運び上げた ${d} / ${s.quota}（${Math.floor(k * 100)}%）`, bx + 9, 25);
    ctx.fillStyle = '#fff';
    ctx.fillText(`運び上げた ${d} / ${s.quota}（${Math.floor(k * 100)}%）`, bx + 8, 24);
    // 財布（運び上げた1個＝¥1）
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(`¥${s.money}`, bx + bw + 14, 27);
    // 背負い袋
    drawSack(ctx, 770, 19, 26, s.player.bag / s.player.bagCap);
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = s.player.bag >= s.player.bagCap ? '#ff8a5a' : '#e8dcc8';
    ctx.fillText(`${s.player.bag}/${s.player.bagCap}`, 786, 25);
    ctx.fillStyle = '#cfc4b4';
    ctx.font = '12px sans-serif';
    ctx.fillText(`次のドリル ¥${s.drillCost}`, 836, 25);
    // 流れの帯: 掘る → 巻き上げ（律速を赤く）
    const y2 = 52;
    ctx.font = 'bold 13px sans-serif';
    const parts: [string, string, boolean][] = [
      ['hand', s.machines.some((m) => m.kind === 'drill') ? `ドリル ${s.rates.drill}${s.bladeCost > 0 ? ` O¥${s.bladeCost}` : ''}` : '手掘りだけ', s.bottleneck === 'drill' || s.bottleneck === 'hand'],
      ['belt', `ベルト ${s.rates.lane}×${s.rates.entries}${s.beltCost > 0 ? ` I¥${s.beltCost}` : ''}`, s.bottleneck === 'belt'],
      ['lift', `巻き上げ ${s.rates.lift}${s.liftCost > 0 ? ` U¥${s.liftCost}` : ''}`, s.bottleneck === 'lift'],
    ];
    // v3: 詰まりの一文は赤い札の中へ（帯を短く）
    const hotTip: Record<string, string> = { hand: '←詰まり', drill: '←詰まり', belt: '←詰まり 別の入口か', lift: '←詰まり' };
    let x = 12;
    for (let i = 0; i < parts.length; i++) {
      const [, base, hot] = parts[i];
      const label = hot ? `${base} ${hotTip[s.bottleneck] ?? ''}` : base;
      const w = ctx.measureText(label).width + 16;
      ctx.fillStyle = hot ? 'rgba(255,80,60,0.85)' : '#2c3640';
      ctx.beginPath();
      ctx.roundRect(x, y2 - 14, w, 20, 5);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 8, y2 + 1);
      x += w + 4;
      if (i < parts.length - 1) {
        ctx.fillStyle = '#8a7a66';
        ctx.fillText('→', x, y2 + 1);
        x += 18;
      }
    }
    ctx.fillStyle = '#9fd0ff';
    ctx.fillText(`＝流れ ${s.rates.inflow}/分`, x + 4, y2 + 1);
    if (this.hint.text) {
      // 次の1つ: 盤面の下の帯
      const hy = this.H - LEG_H - 24;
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

  /** 右上の小さなグラフ: 分ごとの運び上げ（今の分は伸びていく棒） */
  private drawMinuteGraph(s: GameState): void {
    const ctx = this.ctx;
    const vals = s.metrics.upPerMin.map((v) => v ?? 0);
    if (!vals.length) return;
    const n = Math.ceil(s.limit / 600);
    const w = 18 * n + 16;
    const h = 64;
    const x0 = this.W - w - 8;
    const y0 = HUD_H + 8;
    ctx.fillStyle = 'rgba(8,10,14,0.72)';
    ctx.fillRect(x0, y0, w, h);
    const max = Math.max(150, ...vals);
    const cur = Math.floor(Math.max(0, s.tick - 1) / 600);
    for (let i = 0; i < n; i++) {
      const v = vals[i] ?? 0;
      const bh = ((h - 24) * v) / max;
      const bx = x0 + 8 + i * 18;
      ctx.fillStyle = '#2a2f36';
      ctx.fillRect(bx, y0 + h - 14 - (h - 24), 14, h - 24);
      ctx.fillStyle = i === cur && !s.over ? '#8cff9a' : i >= 4 ? '#ffb36b' : '#7fd6ff';
      ctx.fillRect(bx, y0 + h - 14 - bh, 14, bh);
      ctx.fillStyle = '#9aa';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${i + 1}`, bx + 7, y0 + h - 4);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#cfe';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(`分ごとの運び上げ（最高 ${Math.max(...vals)}）`, x0 + 6, y0 + 11);
  }

  private drawLegendBar(s: GameState): void {
    const ctx = this.ctx;
    const y = this.H - LEG_H;
    ctx.fillStyle = '#15120f';
    ctx.fillRect(0, y, this.W, LEG_H);
    const items: LegendItem[] = [
      { label: '自分（つるはし）', draw: (c, x, yy, s2) => drawPlayer(c, x + s2 / 2, yy + s2 / 2, s2, { tool: 'pick', lamp: true }) },
      { label: '土', draw: (c, x, yy, s2) => tileDirt(c, x, yy, s2, 1, 1) },
      { label: '石', draw: (c, x, yy, s2) => tileRock(c, x, yy, s2, 1, 1, ROCK.stone) },
      { label: '硬い岩', draw: (c, x, yy, s2) => tileRock(c, x, yy, s2, 2, 1, ROCK.hard) },
      ...GEM.map((gm, i): LegendItem => ({ label: `${GEM_NAME[i]}の鉱石`, draw: (c, x, yy, s2) => tileOre(c, x, yy, s2, i, 3, gm) })),
      { label: 'ドリル', draw: (c, x, yy, s2) => drawDrill(c, x, yy, s2, 0, 0, true) },
      { label: 'ベルト', draw: (c, x, yy, s2) => drawBelt(c, x, yy, s2, 1, 0) },
      { label: '縦坑（入れると上がる）', draw: (c, x, yy, s2) => tileShaft(c, x, yy, s2, 0) },
    ];
    drawLegend(ctx, 10, y + 6, 22, items, this.W - 20);
    ctx.fillStyle = '#b8ab98';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`運び上げると ノルマも ¥ も 銅1・銀2・金3 進む｜鉱脈 残り ${s.pockets.filter((pk) => pk.cells.some((c) => s.ore[c] > 0)).length}/${s.pockets.length} 本`, this.W - 10, this.H - 12);
    ctx.textAlign = 'left';
  }

  private drawBanners(now: number): void {
    const ctx = this.ctx;
    this.banners = this.banners.filter((b) => now - b.t0 < 2600);
    let y = HUD_H + 70;
    for (const b of this.banners) {
      const k = (now - b.t0) / 2600;
      const pop = k < 0.12 ? easeOutBack(k / 0.12) : 1;
      const a = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(this.W / 2, y);
      ctx.scale(pop, pop);
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = 'center';
      const w = ctx.measureText(b.text).width + 40;
      ctx.fillStyle = 'rgba(10,8,6,0.75)';
      ctx.fillRect(-w / 2, -26, w, 40);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#000';
      ctx.strokeText(b.text, 0, 4);
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, 0, 4);
      ctx.restore();
      y += 48;
    }
  }

  private drawResult(s: GameState): void {
    const ctx = this.ctx;
    const m = s.metrics;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(180, 200, 600, 300);
    ctx.strokeStyle = s.won ? '#ffd84a' : '#ff6a5a';
    ctx.lineWidth = 3;
    ctx.strokeRect(180, 200, 600, 300);
    ctx.lineWidth = 1;
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = s.won ? '#ffd84a' : '#ff8a7a';
    const sec = Math.round(s.tick / 10);
    const medal = !s.won ? '' : s.tick <= 2400 ? '（金: 4:00 以内）' : s.tick <= 3600 ? '（銀: 6:00 以内）' : '（銅）';
    ctx.fillText(s.won ? `帰れる! ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}${medal}` : `最終便が出た—${s.quota - s.lift.delivered} 個が残った`, 480, 250);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#eee';
    const tot = Math.max(1, m.handMined + m.drillMined);
    const lines = [
      `手で掘った ${m.handMined}（${Math.round((m.handMined / tot) * 100)}%）／ドリルが掘った ${m.drillMined}（${Math.round((m.drillMined / tot) * 100)}%）`,
      `最初のドリル ${m.firstDrillTick < 0 ? '—' : (m.firstDrillTick / 10).toFixed(0) + '秒'}／流れ始めた ${m.firstFlowTick < 0 ? '—' : (m.firstFlowTick / 10).toFixed(0) + '秒'}／半分 ${m.halfTick < 0 ? '—' : (m.halfTick / 10).toFixed(0) + '秒'}`,
      `ドリル最大 ${m.maxDrills} 台（刃 Lv${s.bladeLv}）・ベルト ${m.beltsPlaced} マス（Lv${s.beltLv}・入口 ${m.maxEntries}）・巻き上げ機 Lv${s.lift.lv}`,
      `分ごとの運び上げ: ${m.upPerMin.map((v) => v ?? 0).join(' / ')}`,
      `分ごとの詰まり: ${m.bottleneck.map((b) => ({ hand: '手', drill: 'ドリル', belt: 'ベルト', lift: '巻き上げ' })[b] ?? b).join(' / ')}`,
      s.won ? `持ち帰り ¥${s.money}（使わずに残したお金がこの鉱山の稼ぎ）` : `残ったお金 ¥${s.money}`,
      'R でもう一度（別の鉱山）',
    ];
    lines.forEach((l, i) => ctx.fillText(l, 480, 284 + i * 28));
    ctx.textAlign = 'left';
  }
}
