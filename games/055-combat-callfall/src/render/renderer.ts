/**
 * 055-combat-callfall の描画。core の state を読むだけ（書き換えない）。
 * ロジックは 10tps、描画は requestAnimationFrame（main.ts の startLoop）。出来事は state.events を tick ごとに拾う。
 */
import { STRATS, ENEMIES, TUNE } from '../core/game';
import { STRAT_IDS, type GameState, type StratId, type EnemyKind } from '../core/types';
import {
  drawPlayer,
  drawBug,
  drawNestCrack,
  drawShadow,
  drawTurret,
  drawLegend,
  tileDirt,
  tileRock,
  drawStratIcon,
  drawNest,
  drawNestRuin,
  drawBeacon,
  drawMine,
  drawSupplyCrate,
  drawPad,
  drawDropship,
  drawBreach,
  drawNestShell,
  drawAimRing,
  STRAT_COLOR,
} from './sprites';
import { Interp, SmoothValue, Particles, Floaters, Shake, Flash, Light, BannerQueue, easeOutBack, clamp01, hereMarker, type LightSpot } from './juice';

export const TILE = 32;
const VIEW_W = 960;
const VIEW_H = 640;
const HUD_TOP = 56;

// v0.3.0: 虫3種は専用の絵（drawBug）。size は画面の px
const LOOK: Record<EnemyKind, { size: number }> = {
  mite: { size: 32 },
  leaper: { size: 34 },
  charger: { size: 50 },
};

const STRAT_NAME = (id: string) => (id === 'pod' ? '降下' : id === 'gun' ? '銃' : (STRATS[id as StratId]?.name ?? id));

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private terrain: HTMLCanvasElement | null = null;
  private terrainSeed = -1;
  private interp = new Interp(100);
  private camX = new SmoothValue(8, 400);
  private camY = new SmoothValue(8, 400);
  private ps = new Particles(1100);
  private fl = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private tracers: { x: number; y: number; tx: number; ty: number; t0: number; color: string }[] = [];
  private rings: { x: number; y: number; r: number; t0: number; color: string; big: boolean }[] = [];
  private blasts: { x: number; y: number; r: number; t0: number }[] = [];
  private screams: { x: number; y: number; nx: number; ny: number; t0: number }[] = [];
  /** マウスの所（画面の座標、投げる先の輪の予告） */
  hover: { x: number; y: number } | null = null;
  private hurtT = -1e9;
  private whiteT = -1e9;
  private shotT = -1e9;
  private lastNow = 0;
  private lastTick = -1;
  /** 持ち込みの画面で選んでいる物（main.ts が読む） */
  sel: StratId[] = [];
  cards: Rect[] = [];
  launchRect: Rect | null = null;
  slotRects: Rect[] = [];
  /** クリックで地図に投げる枠（-1 なし） */
  armed = -1;
  cam = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.terrainSeed = -1;
    this.sel = [];
    this.armed = -1;
    this.banners.clear();
    this.tracers = [];
    this.rings = [];
    this.blasts = [];
    this.screams = [];
    this.lastTick = -1;
  }

  /** 画面の座標 → 地図のマス（投げる先） */
  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px + this.cam.x) / TILE, y: (py + this.cam.y) / TILE };
  }

  // ───────────── 出来事を拾う ─────────────

  consume(s: GameState): void {
    const now = this.lastNow || performance.now();
    if (s.tick === this.lastTick && s.phase !== 'loadout') return;
    this.lastTick = s.tick;
    const px = (x: number) => x * TILE;
    for (const e of s.events) {
      switch (e.k) {
        case 'shot':
          this.tracers.push({ x: px(e.x), y: px(e.y) - 12, tx: px(e.tx), ty: px(e.ty) - 8, t0: now, color: '#ffe68a' });
          this.shotT = now;
          break;
        case 'turretShot':
          this.tracers.push({ x: px(e.x), y: px(e.y) - 14, tx: px(e.tx), ty: px(e.ty) - 8, t0: now, color: '#8fd0ff' });
          break;
        case 'hit':
          this.flash.hit(e.id, now, 110);
          if (e.dmg >= 20) this.fl.addSum(px(e.x), px(e.y) - 18, 'dmg', e.dmg, e.weak ? '#aab2bc' : '#ffffff', 12, 0.6, 50);
          else if (e.weak) this.fl.addMerge(px(e.x), px(e.y) - 18, '跳弾', '#9aa3ad', 10, 0.5, 40);
          break;
        case 'kill': {
          const big = e.kind === 'charger';
          this.ps.emit(px(e.x), px(e.y) - 6, { count: big ? 26 : 9, colors: ['#9bd84a', '#6aa82a', '#e0f08a', '#3a5a1a'], speed: [40, big ? 220 : 150], life: [0.3, 0.8], size: [2, big ? 6 : 4], gravity: 300, shape: 'circle' });
          if (big) {
            this.shake.add(0.15);
            this.fl.add(px(e.x), px(e.y) - 30, '甲殻 撃破', '#c8d8ff', 15, 1.1);
          }
          break;
        }
        case 'boom': {
          const r = e.r * TILE;
          const c = STRAT_COLOR[e.strat] ?? '#ffcc66';
          const big = e.strat === 'orbital';
          const n = Math.min(70, Math.round(10 + e.r * 14));
          this.ps.emit(px(e.x), px(e.y), { count: n, colors: e.strat === 'napalm' ? ['#ff7a1a', '#ffd23c', '#ff3c1a'] : ['#fff3c0', '#ffb13c', '#ff5a3c', c], speed: [80, 120 + r * 4], life: [0.25, 0.7], size: [3, 7], gravity: 80, drag: 3, shape: 'spark' });
          this.ps.emit(px(e.x), px(e.y), { count: Math.round(n * 0.6), colors: ['#5a5048', '#3a342e', '#7a6e60'], speed: [20, 60 + r], life: [0.8, 1.6], size: [6, 14], gravity: -30, drag: 1.5, shape: 'smoke', jitter: r * 0.4 });
          this.ps.emit(px(e.x), px(e.y), { count: Math.round(n * 0.4), colors: ['#6a5238', '#4a3a28'], speed: [60, 200], life: [0.4, 0.9], size: [2, 5], gravity: 500, shape: 'square' });
          this.rings.push({ x: px(e.x), y: px(e.y), r, t0: now, color: c, big });
          this.blasts.push({ x: px(e.x), y: px(e.y), r: r * 1.8, t0: now });
          this.shake.add(big ? 0.55 : e.strat === 'pod' ? 0.4 : Math.min(0.35, 0.08 + e.r * 0.08));
          if (big) this.whiteT = now;
          break;
        }
        case 'callKills':
          if (e.n >= 3) {
            const name = STRAT_NAME(e.strat);
            this.fl.add(px(e.x), px(e.y) - 40, `${name} ×${e.n}`, e.n >= 15 ? '#ffd84a' : '#ffffff', Math.min(30, 15 + e.n * 0.6), 1.6);
            if (e.n >= 15) this.banners.push(`${name}で ${e.n} 体まとめて吹き飛ばした！`, '#ffd84a', 'big', now, s.tick * 100);
          }
          break;
        case 'call':
          this.ps.emit(px(e.x), px(e.y) - 6, { count: 8, colors: [STRAT_COLOR[e.strat]], speed: [30, 90], life: [0.3, 0.6], size: [2, 3], gravity: 0, shape: 'spark' });
          this.fl.add(px(e.x), px(e.y) - 26, `${STRATS[e.strat].name}！`, STRAT_COLOR[e.strat], 13, 0.8);
          break;
        case 'hurt':
          this.hurtT = now;
          this.flash.hit('p', now, 120);
          this.shake.add(0.12);
          this.fl.addSum(px(s.player.x), px(s.player.y) - 34, 'hurt', -e.dmg, '#ff6a6a', 13, 0.7, 60);
          break;
        case 'stun':
          this.fl.add(px(e.x), px(e.y) - 44, '自分の爆撃で転んだ！', '#ffb0b0', 14, 1.2);
          break;
        case 'nest':
          this.shake.add(0.6);
          this.ps.emit(px(e.x), px(e.y), { count: 60, colors: ['#e0607a', '#8a3a50', '#3a1a24', '#ffd0d8'], speed: [60, 260], life: [0.5, 1.2], size: [3, 8], gravity: 260, shape: 'circle' });
          this.banners.push(e.left > 0 ? `巣を破壊！ 残り ${e.left}` : '巣を全部壊した！ 北の脱出地点へ', '#ff8aa0', 'nest' + e.left, now, s.tick * 100);
          break;
        case 'nestHit':
          this.flash.hit('nest' + e.id, now, 150);
          this.fl.addSum(px(e.x), px(e.y) - 40, 'nest' + e.id, -e.dmg, '#ff9ab0', 14, 0.8, 80);
          break;
        case 'breach':
          this.fl.add(px(e.x), px(e.y) - 20, `巣穴！ ${e.n}体`, '#ffb070', 15, 1.4);
          this.banners.push('地面が割れる——巣穴から群れが来る', '#ffb070', 'breach', now, s.tick * 100);
          break;
        case 'scream':
          // 巣の悲鳴: 巣から湧く所へ赤い筋、大きく揺れて帯
          this.shake.add(0.35);
          this.screams.push({ x: px(e.x), y: px(e.y), nx: px(e.nx), ny: px(e.ny), t0: now });
          this.fl.add(px(e.x), px(e.y) - 24, `群れ ${e.n}体！`, '#ff6a8a', 18, 1.6);
          this.banners.push('巣の悲鳴！ 群れを溶かすまで巣は殻を閉じる', '#ff6a8a', 'scream', now, s.tick * 100);
          break;
        case 'swarmMelted':
          this.ps.emit(px(e.x), px(e.y) - 10, { count: 40, colors: ['#ffd84a', '#ff9ab0', '#fff3c0'], speed: [60, 220], life: [0.5, 1.1], size: [2, 5], gravity: 120, shape: 'spark' });
          this.fl.add(px(e.x), px(e.y) - 48, TUNE.crackSec > 0 ? `殻が割れた！ ×${TUNE.crackMul}` : '殻が割れた！', '#ffd84a', 18, 1.4);
          this.banners.push(TUNE.crackSec > 0 ? `群れを溶かした！ ${TUNE.crackSec}秒だけ巣のダメージ×${TUNE.crackMul}——今だ` : '群れを溶かした！ 巣の殻が開いた——今だ', '#ffd84a', 'melt', now, s.tick * 100);
          this.shake.add(0.2);
          break;
        case 'breachOpen':
          this.ps.emit(px(e.x), px(e.y), { count: 30, colors: ['#6a5238', '#4a3a28', '#8a7050'], speed: [60, 180], life: [0.4, 0.9], size: [3, 6], gravity: 400, shape: 'square' });
          this.shake.add(0.12);
          break;
        case 'down':
          this.banners.push(e.lives > 0 ? `倒れた…… 増援が降りる（残り ${e.lives}）` : '倒れた……増援なし', '#ff6a6a', 'down', now, s.tick * 100);
          this.ps.emit(px(e.x), px(e.y), { count: 24, colors: ['#ff4a4a', '#aa2a2a'], speed: [40, 160], life: [0.4, 0.9], size: [2, 5], gravity: 300, shape: 'circle' });
          break;
        case 'respawn':
          if (s.tick > 1) this.banners.push('増援 降下！', '#8fd0ff', 'respawn', now, s.tick * 100);
          else this.banners.push('降下！ 巣を3つ壊して、北の脱出地点へ', '#8fd0ff', 'start', now, 0);
          break;
        case 'pickup':
          this.fl.add(px(e.x), px(e.y) - 30, 'HP +60　冷却 −10秒', '#6cff9a', 15, 1.2);
          this.ps.emit(px(e.x), px(e.y), { count: 18, colors: ['#6cff9a', '#e8fff0'], speed: [40, 120], life: [0.4, 0.8], size: [2, 4], gravity: -60, shape: 'spark' });
          break;
        case 'extractCalled':
          this.banners.push('脱出艇を呼んだ——着くまでここを守れ', '#6cff9a', 'ex', now, s.tick * 100);
          break;
        case 'shuttle':
          this.banners.push('脱出艇 着陸！ 乗り込め', '#6cff9a', 'shuttle', now, s.tick * 100);
          this.shake.add(0.3);
          break;
        case 'refund':
          // 読みの褒美: 砲撃1発で10体以上 → 冷却が縮む
          this.fl.add(px(e.x), px(e.y) - 56, `読み！ 冷却 −${e.sec}秒`, STRAT_COLOR.orbital, 15, 1.3);
          this.ps.emit(px(e.x), px(e.y) - 20, { count: 18, colors: [STRAT_COLOR.orbital, '#ffffff'], speed: [80, 200], life: [0.4, 0.8], size: [2, 4], gravity: 60, shape: 'spark' });
          break;
        case 'ready':
          this.fl.add(px(s.player.x) + 20, px(s.player.y) - 50, `${STRATS[e.strat].name} OK`, STRAT_COLOR[e.strat], 11, 0.8);
          break;
        case 'end':
          this.banners.push(e.won ? '脱出成功！' : e.reason === 'time' ? '時間切れ——脱出できなかった' : '増援が尽きた', e.won ? '#6cff9a' : '#ff6a6a', 'end', now, s.tick * 100);
          break;
      }
    }
  }

  // ───────────── 地形 ─────────────

  private buildTerrain(s: GameState): void {
    const c = document.createElement('canvas');
    c.width = s.W * TILE;
    c.height = s.H * TILE;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    for (let y = 0; y < s.H; y++)
      for (let x = 0; x < s.W; x++) {
        const v = s.map[y * s.W + x];
        if (v === 1) tileRock(g, x * TILE, y * TILE, TILE, x, y, '#6a6258');
        else {
          tileDirt(g, x * TILE, y * TILE, TILE, x, y);
          // 赤みのある異星の土
          g.fillStyle = 'rgba(120,40,20,0.18)';
          g.fillRect(x * TILE, y * TILE, TILE, TILE);
        }
      }
    this.terrain = c;
    this.terrainSeed = s.seed;
  }

  // ───────────── 描く ─────────────

  draw(s: GameState, now: number, dt: number): void {
    this.lastNow = now;
    const ctx = this.ctx;
    if (this.terrainSeed !== s.seed || !this.terrain) this.buildTerrain(s);
    this.ps.update(dt);
    this.fl.update(dt);
    this.shake.update(dt);
    const p = s.player;
    const pp = this.interp.get('p', p.x * TILE, p.y * TILE, now);
    const mapW = s.W * TILE;
    const mapH = s.H * TILE;
    const camX = this.camX.update(Math.max(0, Math.min(mapW - VIEW_W, pp.x - VIEW_W / 2)), dt);
    // 上の HUD（40px）と枠の帯の分だけ地図の外まで寄せる＝北の発着場が HUD に隠れない（v0.2.0）
    const camY = this.camY.update(Math.max(-HUD_TOP, Math.min(mapH - VIEW_H + 70, pp.y - VIEW_H / 2 + 30)), dt);
    const sh = this.shake.offset(now, 12);
    const cx = Math.round(camX - sh.x);
    const cy = Math.round(camY - sh.y);
    this.cam = { x: cx, y: cy };
    const sx = (x: number) => x * TILE - cx;
    const sy = (y: number) => y * TILE - cy;

    ctx.fillStyle = '#1a1410';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.drawImage(this.terrain!, -cx, -cy);

    // 脱出地点
    const ex = s.extract;
    const allDone = s.nests.every((n) => !n.alive);
    drawPad(ctx, sx(ex.x), sy(ex.y), TILE, allDone, now);

    // 巣
    for (const n of s.nests) {
      if (n.alive) {
        drawNest(ctx, sx(n.x), sy(n.y), TILE * 1.3, n.hp / n.maxHp, now, this.flash.level('nest' + n.id, now, 150));
        if (n.shell) drawNestShell(ctx, sx(n.x), sy(n.y), TILE * 1.3, now);
        else if (n.crack > 0) drawNestCrack(ctx, sx(n.x), sy(n.y), TILE * 1.3, n.crack / Math.max(1, TUNE.crackSec * 10), `×${TUNE.crackMul} ${Math.ceil(n.crack / 10)}秒`, now);
      }
      else drawNestRuin(ctx, sx(n.x), sy(n.y), TILE * 1.3);
    }
    // 巣穴
    for (const b of s.breaches) drawBreach(ctx, sx(b.x), sy(b.y), TILE * 1.2, 1 - b.warn / 20, b.warn === 0, now);

    // 炎
    for (const f of s.fires) {
      const r = f.r * TILE;
      const a = Math.min(1, f.life / 20);
      const g = ctx.createRadialGradient(sx(f.x), sy(f.y), r * 0.1, sx(f.x), sy(f.y), r);
      g.addColorStop(0, `rgba(255,200,60,${0.45 * a})`);
      g.addColorStop(0.7, `rgba(255,90,20,${0.3 * a})`);
      g.addColorStop(1, 'rgba(255,60,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(sx(f.x), sy(f.y), r, r * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
      if (Math.random() < 0.7) {
        const ang = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(Math.random()) * r;
        this.ps.emit(f.x * TILE + Math.cos(ang) * rr, f.y * TILE + Math.sin(ang) * rr * 0.75, { count: 2, colors: ['#ffd23c', '#ff7a1a', '#ff3c1a'], speed: [10, 40], angle: -Math.PI / 2, spread: 0.5, life: [0.3, 0.7], size: [3, 6], gravity: -120, shape: 'circle' });
      }
    }
    for (const m of s.mines) drawMine(ctx, sx(m.x), sy(m.y), TILE, now);
    for (const c of s.crates) drawSupplyCrate(ctx, sx(c.x), sy(c.y), TILE, now);

    // 巣の悲鳴: 巣 → 湧く所へ赤い筋が走る
    this.screams = this.screams.filter((q) => now - q.t0 < 1400);
    for (const q of this.screams) {
      const k = (now - q.t0) / 1400;
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = '#ff3a5a';
      ctx.lineWidth = 6 * (1 - k) + 1;
      ctx.setLineDash([14, 10]);
      ctx.lineDashOffset = -now / 20;
      ctx.beginPath();
      ctx.moveTo(q.nx - cx, q.ny - cy);
      ctx.lineTo(q.x - cx, q.y - cy);
      ctx.stroke();
      ctx.restore();
    }

    // 投げる先の予告（v0.2.0）: 枠を選んでいる時はマウスの所、そうでなければ 1〜4 キーで落ちる前方 4.5 マスに薄い輪
    if (s.phase === 'mission' && p.down === 0) {
      const ready = s.slots.findIndex((sl) => sl.cd === 0 && !sl.pending && sl.charges > 0);
      const slotI = this.armed >= 0 ? this.armed : ready;
      const sl = s.slots[slotI];
      if (sl) {
        let tx = p.x + p.fx * 4.5;
        let ty = p.y + p.fy * 4.5;
        if (this.armed >= 0 && this.hover) {
          const w = this.toWorld(this.hover.x, this.hover.y);
          const d = Math.hypot(w.x - p.x, w.y - p.y);
          const k = d > TUNE.throwRange ? TUNE.throwRange / d : 1;
          tx = p.x + (w.x - p.x) * k;
          ty = p.y + (w.y - p.y) * k;
        }
        const r = sl.id === 'orbital' ? TUNE.orbitalR : sl.id === 'napalm' ? STRATS.napalm.r : sl.id === 'mines' ? 2.4 : sl.id === 'eagle' ? STRATS.eagle.r : 0.9;
        let line: { dx: number; dy: number } | null = null;
        if (sl.id === 'eagle') {
          const d = Math.hypot(tx - p.x, ty - p.y) || 1;
          const ux = (tx - p.x) / d;
          const uy = (ty - p.y) / d;
          line = TUNE.eagleCross ? { dx: -uy, dy: ux } : { dx: ux, dy: uy };
        }
        drawAimRing(ctx, sx(tx), sy(ty), r * TILE, STRAT_COLOR[sl.id], this.armed >= 0 ? 0.9 : 0.4, now, line ? { dx: line.dx * TILE, dy: line.dy * TILE, n: 2 } : null, `${this.armed >= 0 ? '' : slotI + 1 + ' '}${STRATS[sl.id].name}`);
      }
    }

    // 落ちてくる支援の輪（巻き込まれると転ぶ）
    for (const c of s.calls) {
      const col = STRAT_COLOR[c.strat];
      const k = c.delay > 0 ? c.t / c.delay : 0;
      if (c.strat === 'eagle') {
        for (let q = -2; q <= 2; q++) drawBeacon(ctx, sx(c.x + c.dx * q), sy(c.y + c.dy * q), STRATS.eagle.r * TILE, k, col, now + q * 40);
        // 機影が通る
        if (c.t <= 8) {
          const u = 1 - c.t / 8;
          const ox = sx(c.x - c.dx * 8 + c.dx * 16 * u);
          const oy = sy(c.y - c.dy * 8 + c.dy * 16 * u);
          ctx.save();
          ctx.globalAlpha = 0.45;
          ctx.translate(ox, oy);
          ctx.rotate(Math.atan2(c.dy, c.dx) + Math.PI / 2);
          ctx.fillStyle = '#000';
          ctx.beginPath();
          ctx.moveTo(0, -28);
          ctx.lineTo(34, 14);
          ctx.lineTo(0, 6);
          ctx.lineTo(-34, 14);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      } else {
        const r = c.strat === 'orbital' ? TUNE.orbitalR : c.strat === 'napalm' ? STRATS.napalm.r : c.strat === 'mines' ? 2.4 : 0.9;
        drawBeacon(ctx, sx(c.x), sy(c.y), r * TILE, k, col, now);
        // 砲撃は上から光の筋が太る
        if (c.strat === 'orbital' && k < 0.35) {
          ctx.save();
          ctx.globalAlpha = (0.35 - k) * 2.4;
          ctx.fillStyle = '#ffe0d0';
          ctx.fillRect(sx(c.x) - 6 * (1 - k), 0, 12 * (1 - k), sy(c.y));
          ctx.restore();
        }
      }
      // 残り秒
      ctx.save();
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#000';
      const label = (c.t / 10).toFixed(1);
      ctx.strokeText(label, sx(c.x), sy(c.y) - 24);
      ctx.fillStyle = col;
      ctx.fillText(label, sx(c.x), sy(c.y) - 24);
      ctx.restore();
    }

    // 人・敵・機銃座を y の順に
    type D = { y: number; f: () => void };
    const ds: D[] = [];
    const alive = new Set<number | string>(['p']);
    for (const e of s.enemies) {
      alive.add(e.id);
      const ip = this.interp.get(e.id, e.x * TILE, e.y * TILE, now);
      const lk = LOOK[e.kind];
      ds.push({
        y: ip.y,
        f: () => {
          const x = ip.x - cx;
          const y = ip.y - cy;
          drawShadow(ctx, x, y + lk.size * 0.3, lk.size * 0.8);
          const close = Math.hypot(e.x - p.x, e.y - p.y) < 1.2;
          const face = e.vx !== 0 ? (e.vx > 0 ? 1 : -1) : p.x > e.x ? 1 : -1;
          const flash = this.flash.level(e.id, now, 110);
          const lunge = close && e.atkCd > ENEMIES[e.kind].atkEvery - 3 ? 1 : 0;
          drawBug(ctx, x, y - lk.size * 0.15, lk.size, e.kind, face, { bob: ip.moving ? ip.walk : (now / 900 + e.id * 0.17) % 1, flash, lunge, swarm: e.swarm !== undefined, t: now + e.id * 37 });
          if (e.burn > 0) {
            ctx.fillStyle = 'rgba(255,120,30,0.35)';
            ctx.beginPath();
            ctx.arc(x, y - lk.size * 0.2, lk.size * 0.45, 0, Math.PI * 2);
            ctx.fill();
          }
          if (e.kind === 'charger') {
            const w = 36;
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(x - w / 2, y - lk.size * 0.85, w, 5);
            ctx.fillStyle = '#9ab0ff';
            ctx.fillRect(x - w / 2 + 1, y - lk.size * 0.85 + 1, (w - 2) * Math.max(0, e.hp / e.maxHp), 3);
          }
          if (e.mode === 'idle') {
            ctx.fillStyle = 'rgba(255,255,255,0.5)';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('…', x, y - lk.size * 0.7);
          }
        },
      });
    }
    this.interp.keep(alive);
    for (const t of s.turrets) {
      ds.push({
        y: t.y * TILE,
        f: () => {
          const x = sx(t.x);
          const y = sy(t.y);
          drawShadow(ctx, x, y + 12, 30);
          const rec = s.tick - t.shotAt < 1 ? 2 : 0;
          drawTurret(ctx, x - 16 - Math.cos(t.aim) * rec, y - 22 - Math.sin(t.aim) * rec, TILE, t.aim, true);
          const w = 28;
          ctx.fillStyle = 'rgba(0,0,0,0.5)';
          ctx.fillRect(x - w / 2, y + 12, w, 4);
          ctx.fillStyle = '#4aa3e0';
          ctx.fillRect(x - w / 2, y + 12, w * (t.life / (TUNE.sentryLife * 10)), 4);
        },
      });
    }
    ds.push({
      y: pp.y,
      f: () => {
        const x = pp.x - cx;
        const y = pp.y - cy;
        if (p.down > 0) {
          // 増援のポッドが落ちてくる
          const k = 1 - p.down / 30;
          ctx.save();
          drawShadow(ctx, x, y + 8, 20 + k * 20, 0.2 + k * 0.4);
          ctx.fillStyle = '#c0c8d0';
          ctx.strokeStyle = '#2a3038';
          ctx.lineWidth = 2;
          const py = y - (1 - k) * 300;
          ctx.beginPath();
          ctx.moveTo(x, py - 26);
          ctx.lineTo(x + 10, py);
          ctx.lineTo(x - 10, py);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,180,80,0.8)';
          ctx.fillRect(x - 3, py - 40, 6, 14);
          ctx.restore();
          return;
        }
        drawShadow(ctx, x, y + 10, 26);
        const stunned = p.stun > 0;
        const fx = p.fx !== 0 ? (p.fx > 0 ? 1 : -1) : pp.face;
        const tgt = p.aim >= 0 ? s.enemies.find((e) => e.id === p.aim) : null;
        const face = tgt ? (tgt.x > p.x ? 1 : -1) : fx;
        ctx.save();
        if (stunned) {
          ctx.translate(x, y + 6);
          ctx.rotate(face * 1.2);
          ctx.translate(-x, -(y + 6));
        }
        if (p.invuln > 0 && Math.floor(now / 80) % 2 === 0) ctx.globalAlpha = 0.6;
        const sw = clamp01(1 - (now - this.shotT) / 120) * 0.25;
        drawPlayer(ctx, x, y - 4, 30, { face, body: '#c9a23a', tool: 'gun', walk: pp.moving ? pp.walk : 0, swing: sw, flash: this.flash.level('p', now, 120), idle: now });
        ctx.restore();
        if (stunned) {
          for (let k = 0; k < 3; k++) {
            const a = now / 200 + (k * Math.PI * 2) / 3;
            ctx.fillStyle = '#ffe66a';
            ctx.font = '12px sans-serif';
            ctx.fillText('★', x + Math.cos(a) * 14 - 5, y - 26 + Math.sin(a) * 5);
          }
        }
        hereMarker(ctx, x, y + 10, 30, now, '#ffd84a');
      },
    });
    ds.sort((a, b) => a.y - b.y);
    for (const d of ds) d.f();

    // 弾の筋
    this.tracers = this.tracers.filter((t) => now - t.t0 < 90);
    for (const t of this.tracers) {
      ctx.strokeStyle = t.color;
      ctx.globalAlpha = 1 - (now - t.t0) / 90;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(t.x - cx, t.y - cy);
      ctx.lineTo(t.tx - cx, t.ty - cy);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // 爆発の輪
    this.rings = this.rings.filter((r) => now - r.t0 < 450);
    for (const r of this.rings) {
      const k = (now - r.t0) / 450;
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = r.big ? 6 : 3;
      ctx.beginPath();
      ctx.ellipse(r.x - cx, r.y - cy, r.r * (0.4 + k * 0.8), r.r * 0.72 * (0.4 + k * 0.8), 0, 0, Math.PI * 2);
      ctx.stroke();
      if (k < 0.25) {
        ctx.fillStyle = '#fff6d0';
        ctx.globalAlpha = (0.25 - k) * 3;
        ctx.beginPath();
        ctx.ellipse(r.x - cx, r.y - cy, r.r * 0.8, r.r * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    this.ps.draw(ctx, cx, cy);

    // 脱出艇
    if (ex.called) {
      const lift = ex.landed ? 0 : ex.eta < 60 ? ex.eta / 60 : -1;
      if (lift >= 0) drawDropship(ctx, sx(ex.x), sy(ex.y), TILE, lift, now);
    }

    // 暗さ（締め切りが近づくほど夜になる）と明かり
    const dark = 0.25 + 0.4 * clamp01(s.tick / s.deadline);
    const spots: LightSpot[] = [{ x: pp.x - cx, y: pp.y - cy, r: 190, power: 0.95, flicker: 0.05 }];
    for (const c of s.calls) spots.push({ x: sx(c.x), y: sy(c.y), r: 90, power: 0.8, flicker: 0.3 });
    for (const f of s.fires) spots.push({ x: sx(f.x), y: sy(f.y), r: f.r * TILE * 1.6, power: 0.9, flicker: 0.4 });
    for (const t of s.turrets) spots.push({ x: sx(t.x), y: sy(t.y), r: 70, power: 0.6 });
    for (const n of s.nests) if (n.alive) spots.push({ x: sx(n.x), y: sy(n.y), r: 70, power: 0.5, flicker: 0.2 });
    spots.push({ x: sx(ex.x), y: sy(ex.y), r: allDone ? 130 : 60, power: allDone ? 0.9 : 0.4 });
    this.blasts = this.blasts.filter((b) => now - b.t0 < 350);
    for (const b of this.blasts) spots.push({ x: b.x - cx, y: b.y - cy, r: b.r * (1 - (now - b.t0) / 350) + 20, power: 1 });
    this.light.draw(ctx, 0, 0, VIEW_W, VIEW_H, dark, '#0a0818', spots, now);

    // 砲撃の白い閃光
    const wk = 1 - (now - this.whiteT) / 180;
    if (wk > 0) {
      ctx.fillStyle = `rgba(255,250,235,${wk * 0.45})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    this.fl.draw(ctx, cx, cy);

    this.drawArrows(s, cx, cy, now);
    this.drawHud(s, now);

    // 被弾の赤い縁
    const hk = 1 - (now - this.hurtT) / 350;
    const low = p.down === 0 && p.hp < p.maxHp * 0.3 ? 0.35 + 0.25 * Math.sin(now / 160) : 0;
    const rk = Math.max(hk > 0 ? hk * 0.6 : 0, low);
    if (rk > 0) {
      const g = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.35, VIEW_W / 2, VIEW_H / 2, VIEW_W * 0.62);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,20,20,${rk})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }

    // 節目の帯（終わった後は終わりの画面が同じことを言うので出さない、v0.3.0）
    const bn = s.over ? null : this.banners.get(now, 2200, 4000, s.tick * 100);
    if (bn) {
      const k = bn.k;
      const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
      const a = k > 0.8 ? (1 - k) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      // 北の発着場が画面の上に来ている時は、帯を下へ逃がす（発着場を隠さない、v0.2.0）
      const by = this.cam.y < 60 ? 400 : 150;
      ctx.fillRect(0, by, VIEW_W, 56);
      this.fl.avoid = { y0: by, y1: by + 56 };
      ctx.font = `bold ${Math.round(26 * pop)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#000';
      const txt = bn.b.n > 1 ? `${bn.b.text} ×${bn.b.n}` : bn.b.text;
      ctx.strokeText(txt, VIEW_W / 2, by + 28);
      ctx.fillStyle = bn.b.color;
      ctx.fillText(txt, VIEW_W / 2, by + 28);
      ctx.restore();
    } else this.fl.avoid = null;

    if (s.phase === 'loadout') this.drawLoadout(s, now);
    if (s.over) this.drawEnd(s);
  }

  /** 画面の外の巣・脱出地点・巣穴を縁の矢印で（見ていない所の通知） */
  private drawArrows(s: GameState, cx: number, cy: number, now: number): void {
    const ctx = this.ctx;
    const targets: { x: number; y: number; color: string; label: string }[] = [];
    for (const n of s.nests) if (n.alive) targets.push({ x: n.x * TILE - cx, y: n.y * TILE - cy, color: '#ff6a8a', label: '巣' });
    if (s.nests.every((n) => !n.alive)) targets.push({ x: s.extract.x * TILE - cx, y: s.extract.y * TILE - cy, color: '#6cff9a', label: '脱出' });
    for (const b of s.breaches) targets.push({ x: b.x * TILE - cx, y: b.y * TILE - cy, color: '#ffb070', label: '巣穴' });
    const m = 28;
    for (const t of targets) {
      if (t.x > 0 && t.x < VIEW_W && t.y > 40 && t.y < VIEW_H - 80) continue;
      const ax = Math.max(m, Math.min(VIEW_W - m, t.x));
      const ay = Math.max(48 + m, Math.min(VIEW_H - 90, t.y));
      const ang = Math.atan2(t.y - ay, t.x - ax);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(now / 200);
      ctx.fillStyle = t.color;
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-6, 9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = t.color;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 3;
      ctx.strokeText(t.label, ax - Math.cos(ang) * 16, ay - Math.sin(ang) * 16 + 4);
      ctx.fillText(t.label, ax - Math.cos(ang) * 16, ay - Math.sin(ang) * 16 + 4);
      ctx.restore();
    }
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const p = s.player;
    ctx.save();
    ctx.fillStyle = 'rgba(10,12,18,0.72)';
    ctx.fillRect(0, 0, VIEW_W, 40);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    // 残り時間
    const left = Math.max(0, s.deadline - s.tick);
    const mm = Math.floor(left / 600);
    const ss = Math.floor(left / 10) % 60;
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = left < 600 ? (Math.floor(now / 300) % 2 ? '#ff5a5a' : '#ffffff') : '#ffffff';
    ctx.fillText(`残り ${mm}:${String(ss).padStart(2, '0')}`, 12, 20);
    // HP
    const hpw = 150;
    ctx.fillStyle = '#333';
    ctx.fillRect(130, 12, hpw, 16);
    ctx.fillStyle = p.hp < p.maxHp * 0.3 ? '#ff5a5a' : '#6cd06c';
    ctx.fillRect(130, 12, hpw * Math.max(0, p.hp / p.maxHp), 16);
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`HP ${Math.ceil(Math.max(0, p.hp))}`, 136, 20);
    // 増援
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#8fd0ff';
    ctx.fillText(`増援 ${'▼'.repeat(Math.max(0, p.lives))}${'▽'.repeat(Math.max(0, 3 - p.lives))}`, 292, 20);
    // 巣
    let x = 400;
    ctx.fillStyle = '#ffb0c0';
    ctx.fillText('巣', x, 20);
    x += 18;
    for (const n of s.nests) {
      ctx.fillStyle = n.alive ? '#e0607a' : '#555';
      ctx.beginPath();
      ctx.arc(x + 7, 20, 7, 0, Math.PI * 2);
      ctx.fill();
      if (!n.alive) {
        ctx.strokeStyle = '#ddd';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 2, 15);
        ctx.lineTo(x + 12, 25);
        ctx.moveTo(x + 12, 15);
        ctx.lineTo(x + 2, 25);
        ctx.stroke();
      }
      x += 18;
    }
    // 一言
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#ffe9a0';
    const ex = s.extract;
    const note = ex.called && !ex.landed ? `脱出艇まで ${Math.ceil(ex.eta / 10)} 秒——発着場を守れ` : s.note;
    ctx.fillText(note, x + 12, 20);
    // 撃破と最多
    ctx.textAlign = 'right';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`撃破 ${s.metrics.kills}　最多の一撃 ×${s.metrics.maxCall}`, VIEW_W - 12, 20);
    ctx.textAlign = 'left';

    // 支援の枠（下）
    this.slotRects = [];
    const sw = 150;
    const sh = 56;
    const x0 = VIEW_W / 2 - (sw * 4 + 18) / 2;
    const y0 = VIEW_H - sh - 8;
    s.slots.forEach((sl, i) => {
      const rx = x0 + i * (sw + 6);
      this.slotRects.push({ x: rx, y: y0, w: sw, h: sh, index: i });
      const info = STRATS[sl.id];
      const ready = sl.cd === 0 && !sl.pending && sl.charges > 0;
      ctx.fillStyle = this.armed === i ? 'rgba(60,60,20,0.9)' : 'rgba(12,16,24,0.82)';
      ctx.strokeStyle = ready ? STRAT_COLOR[sl.id] : '#445';
      ctx.lineWidth = ready ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.roundRect(rx, y0, sw, sh, 8);
      ctx.fill();
      ctx.stroke();
      drawStratIcon(ctx, rx + 6, y0 + 6, 44, sl.id, !ready);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`${i + 1} ${info.name}`, rx + 56, y0 + 16);
      ctx.font = '12px sans-serif';
      let st: string;
      if (sl.pending) st = '落下中…';
      else if (sl.cd > 0) st = `冷却 ${Math.ceil(sl.cd / 10)}秒`;
      else st = sl.id === 'eagle' ? `使える（残り${sl.charges}）` : '使える';
      ctx.fillStyle = ready ? '#9effb0' : '#aab';
      ctx.fillText(st, rx + 56, y0 + 34);
      ctx.fillStyle = '#889';
      ctx.font = '11px sans-serif';
      ctx.fillText(`着弾 ${(info.delaySec * s.delayMul).toFixed(1)}秒`, rx + 56, y0 + 49);
      if (sl.cd > 0) {
        const tot = sl.id === 'eagle' && sl.charges > 0 ? 20 : info.cdSec * 10;
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(rx + 6, y0 + 6, 44, 44 * Math.min(1, sl.cd / tot));
      }
    });

    // 凡例（右下）
    const items = [
      { label: '自分', draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => drawPlayer(c, lx + ls / 2, ly + ls / 2, ls * 0.9, { body: '#c9a23a', tool: 'gun' }) },
      ...(['mite', 'leaper', 'charger'] as EnemyKind[]).map((k) => ({ label: ENEMIES[k].name, draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => drawBug(c, lx + ls / 2, ly + ls / 2, ls * (k === 'charger' ? 0.95 : 0.8), k, 1) })),
      { label: '悲鳴の群れ', draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => drawBug(c, lx + ls / 2, ly + ls / 2, ls * 0.8, 'mite', 1, { swarm: true }) },
      { label: '巣', draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => drawNest(c, lx + ls / 2, ly + ls / 2 + 2, ls * 0.55, 1, 0) },
      { label: '岩', draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => tileRock(c, lx, ly, ls, 1, 1, '#6a6258') },
      { label: '土', draw: (c: CanvasRenderingContext2D, lx: number, ly: number, ls: number) => tileDirt(c, lx, ly, ls, 1, 1) },
    ];
    ctx.fillStyle = 'rgba(10,12,18,0.6)';
    ctx.fillRect(VIEW_W - 250, 44, 246, 50);
    drawLegend(ctx, VIEW_W - 244, 48, 18, items, 236);
    ctx.restore();
  }

  private drawLoadout(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(6,8,14,0.88)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('持ち込みを 4 つ選ぶ', VIEW_W / 2, 52);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#cdd';
    ctx.fillText('巣は装甲が厚く、銃では割れない。砲撃・空爆・焼夷のどれかが要る。呼んだ支援は遅れて落ちる＝群れが来る所へ投げる', VIEW_W / 2, 80);
    this.cards = [];
    const cw = 290;
    const ch = 150;
    STRAT_IDS.forEach((id, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = VIEW_W / 2 - (cw * 3 + 20) / 2 + col * (cw + 10);
      const y = 104 + row * (ch + 12);
      this.cards.push({ x, y, w: cw, h: ch, index: i });
      const on = this.sel.includes(id);
      const info = STRATS[id];
      ctx.fillStyle = on ? 'rgba(40,50,30,0.95)' : 'rgba(20,24,34,0.95)';
      ctx.strokeStyle = on ? STRAT_COLOR[id] : '#445';
      ctx.lineWidth = on ? 3 : 1.5;
      ctx.beginPath();
      ctx.roundRect(x, y, cw, ch, 10);
      ctx.fill();
      ctx.stroke();
      drawStratIcon(ctx, x + 12, y + 12, 64, id);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`${i + 1} ${info.name}`, x + 88, y + 36);
      if (s.recommend.includes(id)) {
        ctx.fillStyle = '#ffd84a';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText('★おすすめ', x + 200, y + 34);
      }
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#cfd6e0';
      ctx.fillText(`着弾 ${info.delaySec}秒 / 冷却 ${info.cdSec}秒`, x + 88, y + 60);
      const nest = id === 'orbital' || id === 'eagle' || id === 'napalm';
      ctx.fillStyle = nest ? '#ff9ab0' : '#8899aa';
      ctx.fillText(nest ? '巣を壊せる' : '巣には効かない', x + 88, y + 80);
      ctx.fillStyle = '#e8ecf0';
      ctx.font = '12px sans-serif';
      this.wrap(info.desc, x + 14, y + 104, cw - 28, 16);
      if (on) {
        ctx.fillStyle = STRAT_COLOR[id];
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText(`✔ ${this.sel.indexOf(id) + 1}`, x + cw - 50, y + 36);
      }
      ctx.textAlign = 'center';
    });
    const ready = this.sel.length === 4;
    const bx = VIEW_W / 2 - 150;
    const by = 450;
    this.launchRect = { x: bx, y: by, w: 300, h: 54, index: 0 };
    ctx.fillStyle = ready ? `rgba(60,160,90,${0.85 + 0.15 * Math.sin(now / 200)})` : 'rgba(60,70,80,0.9)';
    ctx.beginPath();
    ctx.roundRect(bx, by, 300, 54, 12);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(ready ? '降下（Enter）' : `あと ${4 - this.sel.length} つ（Enter でおすすめ）`, VIEW_W / 2, by + 35);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#aab';
    ctx.fillText('1〜6 / クリックで選ぶ。降りたら WASD で歩く（銃は自動）、1〜4 で支援を前へ投げる（Shift で足元）、枠をクリックしてから地面をクリックでそこへ投げる', VIEW_W / 2, 535);
    ctx.fillText('自分の爆撃の輪に入ると転ぶ（ダメージは無いが動けない）。巣を3つ壊し、北の発着場で脱出艇を呼んで 60 秒守り、乗り込めば勝ち', VIEW_W / 2, 556);
    ctx.restore();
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

  private drawEnd(s: GameState): void {
    const ctx = this.ctx;
    const m = s.metrics;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(VIEW_W / 2 - 280, 230, 560, 250);
    ctx.strokeStyle = s.won ? '#6cff9a' : '#ff6a6a';
    ctx.lineWidth = 2;
    ctx.strokeRect(VIEW_W / 2 - 280, 230, 560, 250);
    ctx.textAlign = 'center';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillStyle = s.won ? '#6cff9a' : '#ff6a6a';
    ctx.fillText(s.won ? '脱出成功' : m.reason === 'time' ? '時間切れ' : '増援が尽きた', VIEW_W / 2, 268);
    ctx.font = '15px sans-serif';
    ctx.fillStyle = '#fff';
    const t = Math.round(s.tick / 10);
    const by = Object.entries(m.killsBy)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${STRAT_NAME(k)} ${v}`)
      .join('・');
    const lines = [
      `時間 ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}　巣 ${m.nestTicks.length}/3　撃破 ${m.kills}`,
      `最多の一撃 ${STRAT_NAME(m.maxCallStrat)} ×${m.maxCall}　10体以上の一撃 ${m.bigCalls} 回`,
      `内訳: ${by}`,
      `呼んだ ${m.calls} 回（空振り ${m.misses}）　自分の爆撃で転んだ ${m.stuns} 回　倒れた ${m.deaths} 回`,
    ];
    lines.forEach((l, i) => ctx.fillText(l, VIEW_W / 2, 300 + i * 26));
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText('次はこれを替えてみる: ' + nextTry(s), VIEW_W / 2, 300 + lines.length * 26 + 4);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText('R でもう一度（次のシード）', VIEW_W / 2, 300 + lines.length * 26 + 32);
    ctx.restore();
  }
}

/**
 * 終わりの画面の一言（v0.3.0）: その回の負け方・数字から「次はこれを替えてみる」を1つだけ選ぶ（持ち込み・投げ方・歩き方）
 */
export function nextTry(s: GameState): string {
  const m = s.metrics;
  const ids = s.slots.map((sl) => sl.id);
  const has = (id: StratId) => ids.includes(id);
  const nests = m.nestTicks.length;
  if (!has('orbital') && !has('eagle')) return '巣を割る砲撃か空爆を持ち込む（焼夷と置く物だけでは巣が硬い）';
  if (m.reason === 'dead' && !has('resupply') && !has('sentry')) return '補給か機銃座を1枠入れて、倒れにくくする';
  if (m.reason === 'dead' && m.misses > m.calls * 0.4) return '群れの「今いる所」でなく、着弾の時に居る所（少し手前）へ投げる';
  if (m.reason === 'dead') return '悲鳴の穴が開く前に、穴の出口へ砲撃・焼夷を置いておく';
  if (m.reason === 'time' && nests >= 3) return '最後の巣の前に発着場への道を確かめて、着いたらすぐ呼ぶ';
  if (m.reason === 'time') return '殻が割れた10秒の間に巣へ撃ち込む（×2）';
  if (m.stuns >= 3) return '自分の爆撃の輪から1歩外へ（転ぶと噛まれる）';
  if (m.maxCall < 15) return '群れを引きつけてから砲撃（1発で10体以上なら冷却が縮む）';
  return has('napalm') || has('mines') ? '持ち込みを1つ替えて、別の勝ち筋を試す（砲撃だけでも勝てる）' : '焼夷か地雷原を悲鳴の穴の出口に撒いてみる';
}
