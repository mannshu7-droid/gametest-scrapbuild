/**
 * 052-combat-meltfield の描画。ロジック（10tps）とは別に requestAnimationFrame で毎フレーム描く。
 * core の state は peek() で受け取り、書き換えない。出来事（events）は consume() で拾って粒子・数字・揺れにする。
 */
import { ENEMIES, PASSIVES, TUNE, WEAPONS, pairOf } from '../core/game';
import type { Enemy, EnemyKind, GameEvent, GameState, PassiveId, WeaponId } from '../core/types';
import { Flash, Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, easeOutCubic, glowFrame, type LightSpot } from './juice';
import { drawBat, drawChest, drawEnemy, drawGem, drawLegend, drawPassiveIcon, drawPlayer, drawShadow, drawSkeleton, drawWeaponIcon, hash01, tileGrass } from './sprites';

export const TILE = 36;
const W = 960;
const H = 640;

const KIND_COLOR: Record<EnemyKind, string> = {
  bat: '#7a4a9e',
  zombie: '#6b9e4a',
  skel: '#e8e2cf',
  ghoul: '#9e4a7a',
  brute: '#a0643a',
  elite: '#d4a020',
};

interface Band {
  text: string;
  color: string;
  t0: number;
  dur: number;
  big: boolean;
  /** 分の帯（出来事が続いたら1本にまとめる） */
  minute?: boolean;
}

/** 火の溜まりの絵（放射グラデーションを毎フレーム作らず、先に作った絵を伸ばして描く＝大波の fps） */
function poolSprite(evo: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 6, 64, 64, 64);
  gr.addColorStop(0, evo ? 'rgba(255,220,240,0.7)' : 'rgba(255,220,120,0.65)');
  gr.addColorStop(0.6, evo ? 'rgba(255,60,120,0.5)' : 'rgba(255,110,30,0.45)');
  gr.addColorStop(1, 'rgba(120,20,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return c;
}

/** 分ごとの野原の色（昼→夕暮れ→宵→夜）。[分, r, g, b, a] */
const SKY: [number, number, number, number, number][] = [
  [0, 255, 240, 200, 0],
  [3, 255, 220, 150, 0.06],
  [5, 255, 160, 90, 0.12],
  [7, 150, 80, 140, 0.16],
  [8.5, 40, 40, 110, 0.22],
  [10, 30, 30, 90, 0.26],
];
const GROUND_N = 32;
function skyAt(min: number): string {
  let i = 0;
  while (i < SKY.length - 2 && SKY[i + 1][0] <= min) i++;
  const a = SKY[i];
  const b = SKY[i + 1];
  const k = clamp01((min - a[0]) / (b[0] - a[0]));
  const m = (j: number) => a[j] + (b[j] - a[j]) * k;
  return `rgba(${m(1) | 0},${m(2) | 0},${m(3) | 0},${m(4).toFixed(2)})`;
}

interface Slash {
  x: number;
  y: number;
  dir: number;
  len: number;
  h: number;
  evo: boolean;
  t0: number;
}

interface Ring {
  x: number;
  y: number;
  r: number;
  color: string;
  t0: number;
  dur: number;
}

export interface CardRect {
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(100, 2.5);
  private camX = new SmoothValue(9, 4);
  private camY = new SmoothValue(9, 4);
  private parts = new Particles(1100);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light();
  private bands: Band[] = [];
  private slashes: Slash[] = [];
  private rings: Ring[] = [];
  private record: { text: string; t0: number } | null = null;
  private lastTickAt = 0;
  private hurtAt = -1e9;
  private levelAt = -1e9;
  private now = 0;
  private poolNorm: HTMLCanvasElement | null = null;
  private ground: HTMLCanvasElement | null = null;
  private groundTint = '';
  private poolEvo: HTMLCanvasElement | null = null;
  /** レベルアップのカード（クリック・タップで選ぶ） */
  cards: CardRect[] = [];
  skipRect: CardRect | null = null;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
  }

  reset(): void {
    this.interp = new Interp(100, 2.5);
    this.parts = new Particles(1100);
    this.floats = new Floaters();
    this.bands = [];
    this.slashes = [];
    this.rings = [];
    this.record = null;
  }

  /** 地面の絵（GROUND_N×GROUND_N マス、端がつながる）を今の野原の色で作り直す。色は数秒に1回しか変わらない */
  private bakeGround(tint: string): void {
    const c = this.ground ?? document.createElement('canvas');
    c.width = c.height = GROUND_N * TILE;
    const g = c.getContext('2d')!;
    for (let ty = 0; ty < GROUND_N; ty++)
      for (let tx = 0; tx < GROUND_N; tx++) {
        const x = tx * TILE;
        const y = ty * TILE;
        tileGrass(g, x, y, TILE, tx, ty);
        const h = hash01(tx, ty, 7);
        if (h < 0.05) {
          // 小さな花
          g.fillStyle = h < 0.025 ? '#f4e36a' : '#f08ab0';
          g.beginPath();
          g.arc(x + TILE * 0.3 + h * 200, y + TILE * 0.6, 2.5, 0, Math.PI * 2);
          g.fill();
        } else if (h > 0.97) {
          g.fillStyle = '#8a8a7a';
          g.beginPath();
          g.ellipse(x + TILE * 0.5, y + TILE * 0.6, 6, 4, 0, 0, Math.PI * 2);
          g.fill();
        }
      }
    g.fillStyle = tint;
    g.fillRect(0, 0, c.width, c.height);
    this.ground = c;
    this.groundTint = tint;
  }

  private toScreen(x: number, y: number, cx: number, cy: number): { x: number; y: number } {
    return { x: (x - cx) * TILE + W / 2, y: (y - cy) * TILE + H / 2 };
  }

  private band(text: string, color = '#ffe9a0', big = true, dur = 2200, minute = false): void {
    // 分の帯の直後（0.6秒以内）に出来事が来たら、1本にまとめる（「6:00 コウモリの川」と「コウモリの川!」が重ならない）
    const last = this.bands[this.bands.length - 1];
    if (!minute && big && last?.minute && this.now - last.t0 < 600) {
      // 分の帯の「・敵が硬くなる…」のような添え書きは残す
      const note = last.text.includes('・敵が') ? last.text.slice(last.text.indexOf('・敵が')) : '';
      last.text = `${last.text.split(' ')[0]} ${text}${note}`;
      last.color = color;
      last.minute = false;
      last.t0 = this.now;
      last.dur = Math.max(last.dur, dur);
      return;
    }
    this.bands.push({ text, color, t0: this.now, dur, big, minute });
    if (this.bands.length > 4) this.bands.shift();
  }

  /** 1 tick 進んだ後に呼ぶ: 出来事を粒子・数字・揺れに変える */
  consume(s: GameState): void {
    const now = performance.now();
    this.now = now;
    this.lastTickAt = now;
    const px = (x: number) => x * TILE;
    // 当たりの数字は大きい物から8つまで（大群で字が埋まらない）
    const hits = s.events.filter((e) => e.type === 'hit').sort((a, b) => (b.n ?? 0) - (a.n ?? 0));
    hits.slice(0, 8).forEach((e) => {
      this.floats.add(px(e.x!), px(e.y!) - 14, String(e.n), e.w === 'pot' ? '#ffb070' : e.w === 'aura' ? '#ffe0a0' : '#ffffff', (e.n ?? 0) >= 30 ? 16 : 12, 0.6);
    });
    for (const e of hits) if (e.id !== undefined) this.flash.hit(e.id, now, 110);
    for (const e of hits.slice(0, 30)) this.parts.emit(px(e.x!), px(e.y!) - 8, { count: 2, colors: ['#fff6c0', '#ffd060'], speed: [40, 120], life: [0.12, 0.25], size: [1.5, 3], shape: 'spark' });
    for (const e of s.events) this.one(e, s, now);
  }

  private one(e: GameEvent, s: GameState, now: number): void {
    const px = (x: number) => x * TILE;
    switch (e.type) {
      case 'kill': {
        const col = KIND_COLOR[e.kind!];
        const big = e.kind === 'elite' || e.kind === 'brute';
        this.parts.emit(px(e.x!), px(e.y!) - 8, { count: big ? 22 : 7, colors: [col, '#ffffff', '#3a1a1a'], speed: [60, big ? 260 : 170], life: [0.25, 0.6], size: [2, big ? 5 : 3.5], gravity: 300, drag: 2 });
        if (e.kind === 'elite') {
          this.shake.add(0.5);
          this.rings.push({ x: e.x!, y: e.y!, r: 3, color: '#ffd84a', t0: now, dur: 500 });
        }
        break;
      }
      case 'slash':
        this.slashes.push({ x: e.x!, y: e.y!, dir: e.dir!, len: e.len!, h: e.h!, evo: !!e.evo, t0: now });
        break;
      case 'aura':
        if (e.evo) this.rings.push({ x: e.x!, y: e.y!, r: e.len!, color: 'rgba(200,140,255,0.8)', t0: now, dur: 350 });
        break;
      case 'throw':
        this.parts.emit(px(e.x!), px(e.y!), { count: 10, colors: e.evo ? ['#ff3a6e', '#ffd0e0', '#ffffff'] : ['#ff8a2a', '#ffd060', '#8a4a2a'], speed: [60, 180], life: [0.2, 0.45], size: [2, 4], gravity: 200 });
        break;
      case 'gem':
        this.parts.emit(px(s.player.x), px(s.player.y) - 10, { count: Math.min(6, e.n!), colors: ['#8fd3ff', '#c0ffd8'], speed: [20, 60], life: [0.2, 0.4], size: [1.5, 2.5], shape: 'spark' });
        break;
      case 'level':
        this.levelAt = now;
        this.rings.push({ x: s.player.x, y: s.player.y, r: 2.4, color: '#8fd3ff', t0: now, dur: 450 });
        this.parts.emit(px(s.player.x), px(s.player.y) - 10, { count: 24, colors: ['#8fd3ff', '#ffffff', '#ffe9a0'], speed: [80, 220], life: [0.3, 0.7], size: [2, 4], shape: 'spark' });
        break;
      case 'pick':
        this.floats.add(px(e.x!), px(e.y!) - 40, e.text!, '#9fe0ff', 15, 1.2);
        break;
      case 'evolve':
        this.shake.add(0.65);
        this.band(e.text!, '#ffd84a', true, 3200);
        this.rings.push({ x: s.player.x, y: s.player.y, r: 5, color: '#ffd84a', t0: now, dur: 700 });
        this.parts.emit(px(s.player.x), px(s.player.y) - 12, { count: 60, colors: ['#ffd84a', '#ffffff', '#ff8a2a'], speed: [120, 380], life: [0.4, 1.0], size: [2, 5], shape: 'spark' });
        break;
      case 'chest':
        this.band(e.text!, '#ffe9a0', false, 2200);
        this.parts.emit(px(e.x!), px(e.y!), { count: 30, colors: ['#ffd84a', '#ffffff'], speed: [80, 240], life: [0.3, 0.8], size: [2, 4], shape: 'spark' });
        break;
      case 'chestDrop':
        this.floats.add(px(e.x!), px(e.y!) - 30, '宝箱!', '#ffd84a', 18, 1.6);
        break;
      case 'hurt':
        this.hurtAt = now;
        this.shake.add(0.22);
        this.floats.addMerge(px(e.x!), px(e.y!) - 40, `-${e.n}`, '#ff6a6a', 14, 0.8);
        break;
      case 'heal':
        this.floats.add(px(e.x!), px(e.y!) - 40, `HP +${e.n}`, '#7aff9a', 15, 1);
        break;
      case 'combo':
        this.floats.add(px(e.x!), px(e.y!) - 30, `×${e.n}`, e.n! >= 15 ? '#ffd84a' : '#ffe9a0', e.n! >= 15 ? 26 : 20, 1.0);
        if (e.n! >= 12) this.shake.add(0.12);
        break;
      case 'minute':
        this.band(e.text!, e.n === 9 ? '#ff8a6a' : '#ffe9a0', true, 2400, true);
        break;
      case 'event':
        this.band(e.text!, e.kind === 'elite' ? '#ffd84a' : '#ffb0a0', true, 2200);
        if (e.kind !== 'elite') this.shake.add(0.15);
        break;
      case 'limit': {
        // 極: 武器の色の輪と「極+n」（終盤も数字が伸びる見た目）
        const wd = WEAPONS[e.w!];
        const nm = s.weapons.find((w) => w.id === e.w)?.evo ? wd.evoName : wd.name;
        this.floats.add(px(s.player.x), px(s.player.y) - 56, `${nm} 極+${e.n}`, '#ffd84a', 17, 1.3);
        this.rings.push({ x: s.player.x, y: s.player.y, r: 1.8, color: '#ffd84a', t0: now, dur: 380 });
        // 極5・極10…の節目: 帯の文字・二重の輪・揺れ（HUD の枠の色も段で変わる）
        if (e.n! % 5 === 0) {
          this.band(`${nm} 極${e.n}!`, e.n! >= 10 ? '#ff9af0' : '#ffd84a', true, 2400);
          this.rings.push({ x: s.player.x, y: s.player.y, r: 3.2, color: e.n! >= 10 ? '#ff9af0' : '#fff2a0', t0: now, dur: 620 });
          this.shake.add(0.12);
        }
        break;
      }
      case 'push':
        if ((e.n ?? 0) > 0) {
          this.rings.push({ x: e.x!, y: e.y!, r: e.len! + 0.8, color: 'rgba(160,220,255,0.9)', t0: now, dur: 300 });
          if (e.n! >= 4) this.shake.add(0.08);
        }
        break;
      case 'record':
        this.record = { text: e.text!, t0: now };
        break;
      case 'win':
        this.band(e.text!, '#fff6c0', true, 6000);
        break;
      case 'dead':
        this.band(e.text!, '#ff6a6a', true, 6000);
        this.shake.add(0.6);
        break;
    }
  }

  /** 毎フレーム描く */
  draw(s: GameState, now: number, dt: number): void {
    this.now = now;
    const ctx = this.ctx;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const alpha = clamp01((now - this.lastTickAt) / 100);
    const paused = !!s.choices || s.over;

    const pl = this.interp.get('p', s.player.x, s.player.y, now);
    const cx = this.camX.update(pl.x, dt);
    const cy = this.camY.update(pl.y, dt);
    const sh = this.shake.offset(now, 12);
    const cam = { x: cx - sh.x / TILE, y: cy - sh.y / TILE };
    const toS = (x: number, y: number) => this.toScreen(x, y, cam.x, cam.y);

    // 地面: 32×32マスの絵を先に作って敷き詰める（毎フレーム486枚のタイルを描かない＝大波の fps）。
    // 分ごとの野原の色（昼→夕暮れ→宵→夜）もその絵に焼き込む（全画面の重ね塗りを足さない）
    ctx.save();
    const tint = s.won ? 'rgba(0,0,0,0)' : skyAt(Math.floor(s.tick / 100) / 6); // 10秒ごとに1段（作り直しは10秒に1回）
    if (!this.ground || this.groundTint !== tint) this.bakeGround(tint);
    const GP = GROUND_N * TILE;
    const ox0 = ((((cam.x * TILE - W / 2) % GP) + GP) % GP);
    const oy0 = ((((cam.y * TILE - H / 2) % GP) + GP) % GP);
    for (let gy = -oy0; gy < H; gy += GP) for (let gx = -ox0; gx < W; gx += GP) ctx.drawImage(this.ground!, Math.round(gx), Math.round(gy));

    // 火の溜まり
    for (const pool of s.pools) {
      const p = toS(pool.x, pool.y);
      const r = pool.r * TILE;
      if (p.x < -r || p.y < -r || p.x > W + r || p.y > H + r) continue;
      const fade = clamp01(pool.life / 6);
      const spr = pool.evo ? (this.poolEvo ??= poolSprite(true)) : (this.poolNorm ??= poolSprite(false));
      ctx.globalAlpha = fade;
      ctx.drawImage(spr, p.x - r, p.y - r, r * 2, r * 2);
      ctx.globalAlpha = 1;
      if (Math.random() < (s.pools.length > 12 ? 0.12 : 0.35))
        this.parts.emit(pool.x * TILE + (Math.random() - 0.5) * r, pool.y * TILE + (Math.random() - 0.5) * r * 0.6, {
          count: 1,
          colors: pool.evo ? ['#ff6aa0', '#ffd0e0'] : ['#ffb040', '#ff6a20'],
          speed: [20, 50],
          angle: -Math.PI / 2,
          spread: 0.4,
          life: [0.3, 0.6],
          size: [2, 4],
          shape: 'circle',
        });
    }

    // 香炉の輪
    const aura = s.weapons.find((w) => w.id === 'aura');
    if (aura) {
      const def = WEAPONS.aura;
      const r = (aura.evo ? def.evo.area : def.area[aura.lv - 1]) * (1 + 0.1 * (s.passives.find((p) => p.id === 'area')?.lv ?? 0)) * TILE;
      const p = toS(pl.x, pl.y);
      const pulse = 0.5 + 0.5 * Math.sin(now / 160);
      const g = ctx.createRadialGradient(p.x, p.y, r * 0.3, p.x, p.y, r);
      g.addColorStop(0, aura.evo ? 'rgba(190,120,255,0.05)' : 'rgba(255,210,140,0.04)');
      g.addColorStop(1, aura.evo ? `rgba(190,120,255,${0.22 + 0.1 * pulse})` : `rgba(255,200,120,${0.18 + 0.08 * pulse})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = aura.evo ? 'rgba(210,160,255,0.6)' : 'rgba(255,220,150,0.5)';
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -now / 40;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 宝石と宝箱
    for (const g of s.gems) {
      const p = toS(g.x, g.y);
      if (p.x < -20 || p.y < -20 || p.x > W + 20 || p.y > H + 20) continue;
      drawGem(ctx, p.x, p.y, TILE, g.v, now);
    }
    for (const c of s.chests) {
      const p = toS(c.x, c.y);
      drawShadow(ctx, p.x, p.y + TILE * 0.3, TILE * 0.7);
      drawChest(ctx, p.x, p.y, TILE * 1.1, now);
    }

    // 敵と自分を y 順に
    type D = { y: number; f: () => void };
    const ds: D[] = [];
    const keep: (string | number)[] = ['p'];
    for (const e of s.enemies) {
      keep.push(e.id);
      const q = this.interp.get(e.id, e.x, e.y, now);
      const p = toS(q.x, q.y);
      if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) continue;
      ds.push({ y: q.y, f: () => this.drawEnemyAt(e, p.x, p.y, q.face, q.walk, now) });
    }
    this.interp.keep(keep);
    const pp = toS(pl.x, pl.y);
    ds.push({
      y: pl.y,
      f: () => {
        const sz = TILE * 1.15;
        drawShadow(ctx, pp.x, pp.y + sz * 0.42, sz * 0.6);
        const hurtK = clamp01(1 - (now - this.hurtAt) / 160);
        const blink = s.player.iframe > 0 && Math.floor(now / 60) % 2 === 0;
        ctx.save();
        if (blink) ctx.globalAlpha = 0.6;
        drawPlayer(ctx, pp.x, pp.y - sz * 0.08, sz, {
          face: s.player.face,
          body: '#3a7ad9',
          tool: 'sword',
          walk: pl.walk,
          flash: hurtK,
          idle: now,
          squash: clamp01(1 - (now - this.levelAt) / 250) * 0.15,
        });
        ctx.restore();
        // HP の帯（足元）
        const hw = 34;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(pp.x - hw / 2, pp.y + sz * 0.5, hw, 5);
        const k = s.player.hp / s.player.maxHp;
        ctx.fillStyle = k > 0.5 ? '#5ad65a' : k > 0.25 ? '#f2c94c' : '#ff4a4a';
        ctx.fillRect(pp.x - hw / 2 + 1, pp.y + sz * 0.5 + 1, (hw - 2) * clamp01(k), 3);
      },
    });
    ds.sort((a, b) => a.y - b.y);
    for (const d of ds) d.f();

    // 回る札
    const orbit = s.weapons.find((w) => w.id === 'orbit');
    if (orbit && (orbit.active > 0 || orbit.evo)) {
      const def = WEAPONS.orbit;
      const n = (orbit.evo ? def.evo.amount : def.amount[orbit.lv - 1]) + (s.passives.find((p) => p.id === 'amount')?.lv ?? 0);
      const r = (orbit.evo ? def.evo.area : def.area[orbit.lv - 1]) * (1 + 0.1 * (s.passives.find((p) => p.id === 'area')?.lv ?? 0)) * TILE;
      const ang = s.orbitAngle + (paused ? 0 : alpha * (orbit.evo ? 0.32 : 0.38));
      for (let k = 0; k < n; k++) {
        const a = ang + (k / n) * Math.PI * 2;
        const x = pp.x + Math.cos(a) * r;
        const y = pp.y + Math.sin(a) * r;
        // 残像
        for (let t = 1; t <= 3; t++) {
          const a2 = a - t * 0.12;
          ctx.fillStyle = orbit.evo ? `rgba(255,216,74,${0.18 / t})` : `rgba(244,240,224,${0.18 / t})`;
          ctx.beginPath();
          ctx.arc(pp.x + Math.cos(a2) * r, pp.y + Math.sin(a2) * r, 7, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a + now / 300);
        ctx.fillStyle = orbit.evo ? '#ffd84a' : '#f4f0e0';
        ctx.strokeStyle = '#7a6a3a';
        ctx.lineWidth = 1.5;
        ctx.fillRect(-6, -9, 12, 18);
        ctx.strokeRect(-6, -9, 12, 18);
        ctx.fillStyle = '#c03a3a';
        ctx.fillRect(-2, -5, 4, 10);
        ctx.restore();
      }
    }

    // 弾
    for (const b of s.shots) {
      const bx = b.x + (paused ? 0 : b.vx * alpha);
      const by = b.y + (paused ? 0 : b.vy * alpha);
      const p = toS(bx, by);
      const a = Math.atan2(b.vy, b.vx);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(a);
      if (b.w === 'wand') {
        const g = ctx.createLinearGradient(-22, 0, 6, 0);
        g.addColorStop(0, 'rgba(140,210,255,0)');
        g.addColorStop(1, b.evo ? 'rgba(255,250,200,0.95)' : 'rgba(140,210,255,0.9)');
        ctx.fillStyle = g;
        ctx.fillRect(-22, -3, 28, 6);
        ctx.fillStyle = b.evo ? '#fffbe0' : '#dff2ff';
        ctx.beginPath();
        ctx.arc(4, 0, b.evo ? 6 : 5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = b.evo ? '#ffe9a0' : '#dfe6f0';
        ctx.strokeStyle = '#4a5260';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-6, -3);
        ctx.lineTo(-6, 3);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#6a4a2a';
        ctx.fillRect(-11, -2, 5, 4);
      }
      ctx.restore();
    }

    // 鞭の薙ぎ
    this.slashes = this.slashes.filter((sl) => now - sl.t0 < 180);
    for (const sl of this.slashes) {
      const k = (now - sl.t0) / 180;
      const p = toS(sl.x, sl.y);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.translate(p.x + sl.dir * (sl.len * TILE) / 2, p.y - 6);
      ctx.scale(sl.dir, 1);
      const L = sl.len * TILE;
      const Hh = sl.h * TILE;
      const g = ctx.createLinearGradient(-L / 2, 0, L / 2, 0);
      g.addColorStop(0, sl.evo ? 'rgba(255,60,60,0.2)' : 'rgba(255,240,200,0.15)');
      g.addColorStop(easeOutCubic(k) * 0.9 + 0.05, sl.evo ? 'rgba(255,90,90,0.95)' : 'rgba(255,255,230,0.95)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, L / 2, Hh * 0.28 * (1 - k * 0.5), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 輪の波紋
    this.rings = this.rings.filter((r) => now - r.t0 < r.dur);
    for (const r of this.rings) {
      const k = (now - r.t0) / r.dur;
      const p = toS(r.x, r.y);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r.r * TILE * easeOutCubic(k), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 粒子・数字（ワールド座標）
    const ox = cam.x * TILE - W / 2;
    const oy = cam.y * TILE - H / 2;
    this.parts.draw(ctx, ox, oy);
    this.floats.draw(ctx, ox, oy);
    ctx.restore();

    // 最後の1分は暗く（夜明け前）、明かりは自分・火・香炉
    const t = s.tick / 10;
    const dark = s.won ? 0 : t >= 510 ? Math.min(0.55, (t - 510) / 60) : 0;
    if (dark > 0) {
      const spots: LightSpot[] = [{ x: pp.x, y: pp.y, r: 230, flicker: 0.05 }];
      // 明かりは画面の中の溜まり 10 個まで（大波で数十個重なると重い）
      let nl = 0;
      for (const pool of s.pools) {
        const p = toS(pool.x, pool.y);
        if (p.x < -80 || p.y < -80 || p.x > W + 80 || p.y > H + 80 || nl >= 10) continue;
        nl++;
        spots.push({ x: p.x, y: p.y, r: pool.r * TILE * 2.2, power: 0.8, flicker: 0.2 });
      }
      this.light.draw(ctx, 0, 0, W, H, dark, '#0a0a24', spots, now);
    }
    if (s.won) {
      // 夜明けの光
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(255,220,160,0.25)');
      g.addColorStop(1, 'rgba(255,220,160,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    // 被弾の縁
    const hk = clamp01(1 - (now - this.hurtAt) / 300);
    const lowHp = s.player.hp / s.player.maxHp < 0.3 ? 0.35 + 0.2 * Math.sin(now / 150) : 0;
    const edge = Math.max(hk * 0.6, lowHp);
    if (edge > 0) {
      const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.8);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,20,20,${edge})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    this.drawEdgeArrows(s, toS, now);
    this.drawHud(s, now);
    this.drawBands(now);
    if (s.choices) this.drawChoices(s, now);
    else {
      this.cards = [];
      this.skipRect = null;
    }
    if (s.over) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(W / 2 - 220, H - 120, 440, 64);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      const m = s.metrics;
      ctx.fillText(`${s.won ? '夜明けまで生き残った' : '倒れた'}　撃破 ${m.kills}・Lv${s.level}・進化 ${m.evolutions.length}・最多 ×${m.maxCombo}`, W / 2, H - 92);
      ctx.font = '14px sans-serif';
      ctx.fillText('R でもう一度', W / 2, H - 68);
      ctx.restore();
    }
  }

  private drawEnemyAt(e: Enemy, x: number, y: number, face: number, walk: number, now: number): void {
    const ctx = this.ctx;
    const def = ENEMIES[e.kind];
    const size = def.r * 2 * TILE * 1.25;
    const fl = this.flash.level(e.id, now, 110);
    const bob = ((now / 420 + e.id * 0.37) % 1) || 0.01;
    drawShadow(ctx, x, y + size * 0.42, size * 0.6, 0.3);
    if (e.kind === 'bat') drawBat(ctx, x, y - size * 0.2, size, (now / 160 + e.id * 0.3) % 1, fl);
    else if (e.kind === 'skel') drawSkeleton(ctx, x, y - size * 0.05, size, face, walk || bob, fl);
    else {
      const shape = e.kind === 'zombie' ? 'grunt' : e.kind === 'ghoul' ? 'runner' : 'brute';
      if (e.kind === 'elite') {
        const g = ctx.createRadialGradient(x, y, size * 0.2, x, y, size * 0.9);
        g.addColorStop(0, 'rgba(255,216,74,0.35)');
        g.addColorStop(1, 'rgba(255,216,74,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - size, y - size, size * 2, size * 2);
      }
      drawEnemy(ctx, x, y - size * 0.05, size, shape, KIND_COLOR[e.kind], face, { bob: walk || bob, flash: fl, lunge: e.stun > 0 ? 0 : 0.15 * Math.max(0, Math.sin(now / 200 + e.id)) });
      if (e.kind === 'elite') {
        // 冠
        ctx.fillStyle = '#ffd84a';
        ctx.strokeStyle = '#7a5a10';
        ctx.lineWidth = 1.2;
        const cy = y - size * 0.62;
        ctx.beginPath();
        ctx.moveTo(x - 10, cy + 6);
        ctx.lineTo(x - 10, cy - 4);
        ctx.lineTo(x - 5, cy + 1);
        ctx.lineTo(x, cy - 7);
        ctx.lineTo(x + 5, cy + 1);
        ctx.lineTo(x + 10, cy - 4);
        ctx.lineTo(x + 10, cy + 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    if ((e.kind === 'brute' || e.kind === 'elite') && e.hp < e.maxHp) {
      const w = size * 0.9;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - w / 2, y - size * 0.75, w, 4);
      ctx.fillStyle = e.kind === 'elite' ? '#ffd84a' : '#ff7a4a';
      ctx.fillRect(x - w / 2, y - size * 0.75, w * clamp01(e.hp / e.maxHp), 4);
    }
  }

  /** 画面の外の宝箱・宝の主を縁の矢印で知らせる */
  private drawEdgeArrows(s: GameState, toS: (x: number, y: number) => { x: number; y: number }, now: number): void {
    const ctx = this.ctx;
    const items: { x: number; y: number; col: string; label: string }[] = [];
    for (const c of s.chests) items.push({ x: c.x, y: c.y, col: '#ffd84a', label: '宝箱' });
    for (const e of s.enemies) if (e.kind === 'elite') items.push({ x: e.x, y: e.y, col: '#ffb040', label: '宝の主' });
    for (const it of items) {
      const p = toS(it.x, it.y);
      if (p.x > 20 && p.x < W - 20 && p.y > 90 && p.y < H - 30) continue;
      const a = Math.atan2(p.y - H / 2, p.x - W / 2);
      const ex = Math.max(28, Math.min(W - 28, W / 2 + Math.cos(a) * W));
      const ey = Math.max(100, Math.min(H - 36, H / 2 + Math.sin(a) * W));
      const pulse = 0.7 + 0.3 * Math.sin(now / 150);
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(a);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = it.col;
      ctx.strokeStyle = '#000';
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-6, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = it.col;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 3;
      ctx.strokeText(it.label, ex - Math.cos(a) * 20, ey - Math.sin(a) * 20 + 4);
      ctx.fillText(it.label, ex - Math.cos(a) * 20, ey - Math.sin(a) * 20 + 4);
      ctx.restore();
    }
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.save();
    // 経験の帯
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, W, 14);
    ctx.fillStyle = '#4ab3ff';
    ctx.fillRect(1, 1, (W - 2) * clamp01(s.xp / s.xpNext), 12);
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(`Lv ${s.level}`, 6, 11);
    // 時計
    const t = Math.floor(s.tick / 10);
    const left = Math.max(0, Math.floor(s.runTicks / 10) - t);
    ctx.textAlign = 'center';
    ctx.font = 'bold 24px sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    const clock = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    ctx.strokeText(clock, W / 2, 42);
    ctx.fillStyle = left <= 60 ? '#ff9a7a' : '#ffffff';
    ctx.fillText(clock, W / 2, 42);
    ctx.font = '12px sans-serif';
    ctx.strokeText(`夜明けまで ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}・${s.waveName}`, W / 2, 58);
    ctx.fillStyle = '#e0e6f0';
    ctx.fillText(`夜明けまで ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}・${s.waveName}`, W / 2, 58);
    // 撃破・HP
    ctx.textAlign = 'right';
    ctx.font = 'bold 16px sans-serif';
    ctx.strokeText(`撃破 ${s.metrics.kills}`, W - 10, 36);
    ctx.fillStyle = '#ffe9a0';
    ctx.fillText(`撃破 ${s.metrics.kills}`, W - 10, 36);
    ctx.font = '12px sans-serif';
    const nxt = s.nextEliteSec >= 0 ? `次の宝の主 ${Math.floor(s.nextEliteSec / 60)}:${String(s.nextEliteSec % 60).padStart(2, '0')}` : '';
    ctx.strokeText(nxt, W - 10, 54);
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(nxt, W - 10, 54);
    // 武器と受け身
    const S = 28;
    let x = 8;
    const y = 20;
    for (const w of s.weapons) {
      if (w.ex >= 5) {
        // 極の段で武器の枠が変わる: 極5 で金の枠、極10 で桃色の脈打つ二重の枠
        const tier10 = w.ex >= 10;
        const pulse = tier10 ? 0.5 + 0.5 * Math.sin(now / 180) : 1;
        ctx.lineWidth = 2;
        ctx.strokeStyle = tier10 ? `rgba(255,154,240,${0.55 + 0.45 * pulse})` : '#ffd84a';
        ctx.strokeRect(x - 2, y - 2, S + 4, S + 4);
        if (tier10) {
          ctx.strokeStyle = 'rgba(255,216,74,0.9)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 4.5, y - 4.5, S + 9, S + 9);
        }
      }
      drawWeaponIcon(ctx, x, y, S, w.id, w.evo);
      this.pips(x, y + S + 2, S, w.evo ? 5 : w.lv, 5, w.evo ? '#ffd84a' : '#8fd3ff');
      if (w.ex > 0) {
        // 極の段数（何度でも伸びる）: アイコンの右下の札（経験の帯と重ならない）
        const tag = `極${w.ex}`;
        ctx.font = 'bold 10px sans-serif';
        const tw = ctx.measureText(tag).width + 5;
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(x + S - tw + 3, y + S - 11, tw, 12);
        ctx.textAlign = 'right';
        ctx.fillStyle = w.ex >= 10 ? '#ff9af0' : '#ffd84a';
        ctx.fillText(tag, x + S + 1, y + S - 1);
      }
      x += S + 4;
    }
    x += 6;
    for (const p of s.passives) {
      drawPassiveIcon(ctx, x, y, S, p.id);
      this.pips(x, y + S + 2, S, p.lv, PASSIVES[p.id].max, '#c0a0ff');
      x += S + 4;
    }
    // 進化の見通し（次の1つの考え: 何と組むと進化するか）
    const lines: string[] = [];
    for (const w of s.weapons) {
      if (w.evo) continue;
      const pair = WEAPONS[w.id].pair;
      const has = s.passives.some((p) => p.id === pair);
      lines.push(`${WEAPONS[w.id].name} Lv${w.lv}/5 ＋ ${PASSIVES[pair].name}${has ? '✓' : '？'} → ${WEAPONS[w.id].evoName}`);
    }
    // 終盤の硬さの予告（8分目から敵の HP ×lateHp。進化していないと削れない）
    const lateSec = TUNE.lateFrom * 60;
    const sec = s.tick / 10;
    if (TUNE.lateHp > 1 && sec >= lateSec - 150 && sec < lateSec + 20 && s.weapons.some((w) => !w.evo)) {
      const left = Math.max(0, Math.ceil(lateSec - sec));
      lines.unshift(left > 0 ? `あと ${left} 秒で敵が硬くなる（×${TUNE.lateHp}）— 進化を急げ` : `敵が硬くなった — 進化した武器が頼り`);
    }
    ctx.textAlign = 'left';
    ctx.font = '11px sans-serif';
    lines.slice(0, 4).forEach((l, i) => {
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(l, 8, y + S + 18 + i * 14);
      ctx.fillStyle = l.includes('硬く') ? '#ff9a7a' : l.includes('Lv5/5') && l.includes('✓') ? '#ffd84a' : '#cfe0ff';
      ctx.fillText(l, 8, y + S + 18 + i * 14);
    });
    // 凡例（下の端）
    const it = (k: EnemyKind, label: string) => ({
      label,
      draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => {
        if (k === 'bat') drawBat(c, lx + ls / 2, ly + ls / 2, ls);
        else if (k === 'skel') drawSkeleton(c, lx + ls / 2, ly + ls / 2, ls);
        else drawEnemy(c, lx + ls / 2, ly + ls / 2, ls, k === 'zombie' ? 'grunt' : k === 'ghoul' ? 'runner' : 'brute', KIND_COLOR[k]);
      },
    });
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, H - 26, W, 26);
    drawLegend(ctx, 6, H - 23, 20, [
      { label: '自分', draw: (c, lx, ly, ls) => drawPlayer(c, lx + ls / 2, ly + ls / 2, ls, { body: '#3a7ad9', tool: 'sword' }) },
      it('bat', 'コウモリ'),
      it('zombie', '屍'),
      it('skel', '骨'),
      it('ghoul', '食屍鬼'),
      it('brute', '大鬼'),
      it('elite', '宝の主（宝箱）'),
      { label: '経験の石', draw: (c, lx, ly, ls) => drawGem(c, lx + ls / 2, ly + ls / 2, ls * 1.6, 2) },
      { label: '宝箱（進化）', draw: (c, lx, ly, ls) => drawChest(c, lx + ls / 2, ly + ls / 2, ls, now) },
    ]);
    // 1分の戦績
    if (this.record && now - this.record.t0 < 5000) {
      const k = clamp01((5000 - (now - this.record.t0)) / 600);
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.font = 'bold 14px sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(this.record.text, W / 2, H - 38);
      ctx.fillStyle = '#ffe9a0';
      ctx.fillText(this.record.text, W / 2, H - 38);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  private pips(x: number, y: number, w: number, n: number, max: number, col: string): void {
    const ctx = this.ctx;
    const g = (w - (max - 1) * 1) / max;
    for (let i = 0; i < max; i++) {
      ctx.fillStyle = i < n ? col : 'rgba(255,255,255,0.15)';
      ctx.fillRect(x + i * (g + 1), y, g, 3);
    }
  }

  private drawBands(now: number): void {
    const ctx = this.ctx;
    this.bands = this.bands.filter((b) => now - b.t0 < b.dur);
    // 一番新しい大きな帯を中央上に、小さい帯はその下へ
    let yy = 140;
    for (const b of this.bands.slice(-2)) {
      const k = (now - b.t0) / b.dur;
      const pop = easeOutBack(clamp01((now - b.t0) / 280));
      const a = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = a;
      const fs = b.big ? 28 : 18;
      ctx.font = `bold ${Math.round(fs * (0.6 + 0.4 * pop))}px sans-serif`;
      ctx.textAlign = 'center';
      const tw = ctx.measureText(b.text).width;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(W / 2 - tw / 2 - 18, yy - fs, tw + 36, fs + 14);
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.strokeText(b.text, W / 2, yy);
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, W / 2, yy);
      ctx.restore();
      yy += fs + 22;
    }
  }

  private drawChoices(s: GameState, now: number): void {
    const ctx = this.ctx;
    const cs = s.choices!;
    ctx.save();
    ctx.fillStyle = 'rgba(8,10,20,0.62)';
    ctx.fillRect(0, 0, W, H);
    const first = s.weapons.length === 0;
    ctx.textAlign = 'center';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillStyle = '#ffe9a0';
    ctx.fillText(first ? '最初の武器を選ぶ（〇〇だけで10分生き残る説？）' : `レベルアップ! Lv${s.level}`, W / 2, 92);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText(first ? '1〜6 キー／クリックで選ぶ。攻撃は自動、操作は歩くだけ' : '1/2/3 キー／クリックで選ぶ・X で見送り（HP+15）。光る枠が「次の1つ」', W / 2, 114);
    this.cards = [];
    const n = cs.length;
    const cw = first ? 290 : 280;
    const ch = first ? 120 : 200;
    const cols = first ? 3 : n;
    const gap = 16;
    const totalW = cols * cw + (cols - 1) * gap;
    cs.forEach((c, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = W / 2 - totalW / 2 + col * (cw + gap);
      const y = 140 + row * (ch + gap);
      const rec = i === s.recommend && !first;
      const pop = easeOutBack(clamp01((now - this.levelAt) / 300 - i * 0.08));
      ctx.save();
      ctx.translate(x + cw / 2, y + ch / 2);
      ctx.scale(0.85 + 0.15 * pop, 0.85 + 0.15 * pop);
      ctx.translate(-(x + cw / 2), -(y + ch / 2));
      ctx.fillStyle = c.kind === 'weapon' ? '#1e2a3a' : c.kind === 'passive' ? '#2a2238' : '#1e3a28';
      ctx.strokeStyle = '#8899aa';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x, y, cw, ch, 10);
      ctx.fill();
      ctx.stroke();
      if (rec) glowFrame(ctx, x - 2, y - 2, cw + 4, ch + 4, '#ffd84a', 0.5 + 0.5 * Math.sin(now / 200));
      if (c.kind === 'weapon') drawWeaponIcon(ctx, x + 12, y + 12, 44, c.id as WeaponId);
      else if (c.kind === 'passive') drawPassiveIcon(ctx, x + 12, y + 12, 44, c.id as PassiveId);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`${i + 1}. ${c.name}`, x + 66, y + 32);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = c.toLv === 1 ? '#7aff9a' : c.toLv > 5 ? '#ffd84a' : '#9fd8ff';
      ctx.fillText(c.kind === 'heal' ? '' : c.toLv === 1 ? '新しい' : c.toLv > 5 ? `極 +${c.toLv - 6} → +${c.toLv - 5}（何度でも）` : `Lv${c.toLv - 1} → Lv${c.toLv}`, x + 66, y + 50);
      ctx.fillStyle = '#dfe6f0';
      ctx.font = '13px sans-serif';
      this.wrap(c.desc, x + 12, y + 76, cw - 24, 17);
      // 次の1つ: 何と組むと進化するか
      ctx.fillStyle = '#ffd84a';
      ctx.font = 'bold 12px sans-serif';
      this.wrap(c.hint, x + 12, y + ch - (first ? 14 : 40), cw - 24, 15);
      if (rec) {
        ctx.fillStyle = '#ffd84a';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('次の1つ', x + cw - 10, y + 20);
      }
      ctx.restore();
      this.cards.push({ x, y, w: cw, h: ch, index: i });
    });
    if (!first) {
      const sx = W / 2 - 90;
      const sy = 140 + ch + 24;
      ctx.fillStyle = '#2a2a2a';
      ctx.strokeStyle = '#777';
      ctx.beginPath();
      ctx.roundRect(sx, sy, 180, 34, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ddd';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('X. 見送る（HP+15）', W / 2, sy + 22);
      this.skipRect = { x: sx, y: sy, w: 180, h: 34, index: -1 };
    } else this.skipRect = null;
    // 今の持ち物の組の一覧（「何と組むと進化するか」の表）
    if (!first) {
      ctx.textAlign = 'center';
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#b8c4d8';
      const pairs = (Object.keys(WEAPONS) as WeaponId[]).map((w) => `${WEAPONS[w].name}＋${PASSIVES[WEAPONS[w].pair].name}`);
      ctx.fillText('進化の組: ' + pairs.slice(0, 3).join('　'), W / 2, H - 92);
      ctx.fillText(pairs.slice(3).join('　') + '（武器 Lv5＋組の受け身で宝箱を取ると進化）', W / 2, H - 74);
    }
    ctx.restore();
    void pairOf;
  }

  private wrap(text: string, x: number, y: number, w: number, lh: number): void {
    const ctx = this.ctx;
    let line = '';
    let yy = y;
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > w) {
        ctx.fillText(line, x, yy);
        line = ch;
        yy += lh;
      } else line += ch;
    }
    if (line) ctx.fillText(line, x, yy);
  }
}
