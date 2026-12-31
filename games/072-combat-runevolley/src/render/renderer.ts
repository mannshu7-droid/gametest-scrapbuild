import { applyDamage, evalCast, offerCount, partText, stokeX, TUNE, waveHp } from '../core/game';
import { ELS, HAND, PART_DEFS, SLOTS, type CastLog, type Enemy, type GameState } from '../core/types';
import { BannerQueue, Flash, Floaters, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, easeOutCubic, hereMarker } from './juice';
import {
  PART_CAT_COLOR,
  RUNE_COLOR,
  drawBoostIcon,
  drawBoss,
  drawCampfire,
  drawElementGlyph,
  drawEnemy,
  drawLegend,
  drawPartIcon,
  drawPlayer,
  drawRuneCard,
  drawShadow,
  tileRock,
  type EnemyShape as SpriteShape,
} from './sprites';

export const W = 1216;
export const H = 800;

const ENEMY_COLOR: Record<string, string> = { grunt: '#6abf4b', runner: '#d9a03f', brute: '#8a5ac2', archer: '#4fa3a3' };
const ENEMY_NAME: Record<string, string> = { grunt: '雑兵', runner: '走り屋', brute: '重兵', archer: '射手', boss: '大将' };
const CARD_W = 112;
const CARD_H = 156;
const CARD_Y = 548;
const PART_Y = 350;
const PART_W = 150;
const PART_H = 96;
const ARENA_Y = 48;
const ARENA_H = 290;
const HERO = { x: 120, y: 250 };

export function fmt(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`;
  if (n >= 1e4) return `${Math.round(n / 1000)}k`;
  return Math.round(n).toLocaleString('en-US');
}

const cardX = (i: number) => (W - HAND * (CARD_W + 10) + 10) / 2 + i * (CARD_W + 10);
const partX = (i: number) => 236 + i * (PART_W + 12);
function enemyX(i: number, n: number): number {
  return 340 + (i + (5 - n) / 2) * 182;
}
const ENEMY_Y = 200;
/** v0.3.0: 大きな帯の文字の中心（闘技場の上半分） */
const BANNER_Y = 92;

interface Anim {
  log: CastLog;
  t0: number;
  stepMs: number;
  volleyAt: number;
  impactAt: number;
  end: number;
  applied: boolean;
  /** 当たった時に出す帯（波を越えた等。撃つ絵より先に出さない） */
  pending: (() => void)[];
  /** 撃つ前の手札の位置（飛んでいく札の出発点） */
  from: { x: number; y: number }[];
}

export interface Hit {
  card?: number;
  enemy?: number;
  part?: number;
  offer?: number;
  boost?: boolean;
  btn?: 'cast' | 'discard' | 'reroll' | 'leave' | 'left' | 'right' | 'sell';
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private ps = new Particles(700);
  private fl = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private gold = new SmoothValue(6, 40);
  private anim: Anim | null = null;
  /** 見せている HP（当たるまで前の値のまま） */
  private shown = new Map<number, number>();
  private dying = new Map<number, number>();
  private pickAt = new Map<number, number>();
  private swingAt = -1e9;
  private lastWave = -1;
  private lastEl = 0;
  private bigHit = { v: 0, at: -1e9 };
  ui = { human: true, hover: {} as Hit, selPart: -1 };

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
  }

  reset(): void {
    this.ps.clear();
    this.fl.clear();
    this.banners.clear();
    this.anim = null;
    this.shown.clear();
    this.dying.clear();
    this.lastWave = -1;
    this.ui.selPart = -1;
  }

  /** 1 tick の後に呼ぶ: 出来事を拾って手応えを出す */
  consume(s: GameState): void {
    const now = performance.now();
    for (const e of s.events) {
      switch (e.t) {
        case 'wave':
          if (this.anim) this.applyImpact(this.anim, now);
          this.anim = null;
          this.shown.clear();
          this.dying.clear();
          this.lastEnemies = [];
          this.ui.selPart = -1;
          this.banners.clear();
          if (e.boss) this.banners.pushUrgent(`大将の波 — 左端の部品が眠る`, '#ff7a9a', 'wave', now);
          else this.banners.pushUrgent(`波 ${e.wave + 1} / ${s.waves} — 合計 HP ${fmt(waveHp(e.wave))}`, '#ffd84a', 'wave', now);
          break;
        case 'cast': {
          if (this.anim && !this.anim.applied) this.applyImpact(this.anim, now);
          const log = e.log;
          const n = log.steps.length;
          const fast = !this.ui.human;
          const stepMs = fast ? 70 : Math.max(90, Math.min(160, 1100 / n));
          const volleyAt = now + n * stepMs + 120;
          this.anim = { log, t0: now, stepMs, volleyAt, impactAt: volleyAt + 320, end: volleyAt + 900, applied: false, pending: [], from: log.cards.map((_, k) => ({ x: cardX(k) + CARD_W / 2, y: CARD_Y + CARD_H / 2 })) };
          this.swingAt = volleyAt;
          this.lastEl = log.el;
          // v0.3.0「今が背水」: 残りが最後の 1 手になり、背水の印が起きている時に知らせる
          if (s.phase === 'battle' && s.castsLeft === 1 && !s.over) {
            const j = s.parts.findIndex((p) => p.kind === 'lastCast');
            if (j >= 0 && !(s.boss && TUNE.bossSleep && j === 0)) {
              const p = s.parts[j];
              const x = TUNE.sureAdd ? 1 + 2 * p.lv : Math.pow(3, p.lv);
              this.anim.pending.push(() => this.banners.push(`最後の手数 — 今が背水 ×${x}`, '#ff7a3d', 'last', performance.now()));
            }
          }
          break;
        }
        case 'stoke':
          this.fl.add(W / 2, CARD_Y - 16, `${e.n} 枚 捨てた → 火種 ×${stokeX(e.total).toFixed(2)}（次の 1 撃）`, '#ff9a3d', 18, 1.1);
          for (let k = 0; k < 18; k++) this.ps.emit(W / 2 + (k - 9) * 8, CARD_Y - 4, { count: 1, colors: ['#ff6a3d', '#ffd84a', '#ff9a3d'], speed: [40, 120], angle: -Math.PI / 2, spread: 0.5, life: [0.4, 0.9], size: [2, 4], gravity: -60 });
          break;
        case 'discard':
          for (let k = 0; k < e.n; k++) this.ps.emit(cardX(HAND - 1 - k) + CARD_W / 2, CARD_Y + 20, { count: 6, colors: ['#9aa3b2', '#5b6170'], speed: [60, 160], angle: -Math.PI / 2, spread: 1.2, life: [0.3, 0.6], size: [2, 4] });
          // v0.3.0: 火種がある時は火種の字だけ（2 つの字が重なっていた）
          if (!(TUNE.stokeMul > 0)) this.fl.add(W / 2, CARD_Y - 16, `${e.n} 枚 捨てて引き直し`, '#cfd6e0', 16);
          break;
        case 'clear': {
          const show = () => {
            this.banners.pushUrgent(`波 ${e.wave + 1} を越えた！  +¥${e.reward}${e.interest ? `  利子 +¥${e.interest}` : ''}`, '#7dff9a', 'clear', performance.now());
            for (let k = 0; k < 14 + e.interest * 4; k++) this.ps.emit(W / 2 + (k - 7) * 14, 30, { count: 1, colors: ['#ffd84a', '#ffb800'], speed: [80, 200], angle: Math.PI / 2, spread: 0.8, life: [0.6, 1.1], size: [3, 5], gravity: 300, shape: 'circle' });
          };
          if (this.anim && !this.anim.applied) this.anim.pending.push(show);
          else show();
          break;
        }
        case 'buy': {
          const x = partX(e.slot) + PART_W / 2;
          this.ps.emit(x, PART_Y + PART_H / 2, { count: 24, colors: [PART_CAT_COLOR[PART_DEFS[e.kind].cat], '#ffffff'], speed: [80, 240], life: [0.3, 0.7], size: [2, 4], shape: 'spark' });
          this.fl.add(x, PART_Y - 6, e.merged ? `${PART_DEFS[e.kind].name} 段 +1！` : PART_DEFS[e.kind].name, '#ffffff', 18);
          this.flash.hit(`p${e.slot}`, now, 260);
          this.shake.add(0.12);
          break;
        }
        case 'boost':
          this.fl.add(W / 2, CARD_Y + 40, e.kind === 'el' ? `${ELS[e.el]}の札 全部 +3` : e.kind === 'same' ? '同じ属性の倍率 +1' : '連の倍率 +1', RUNE_COLOR[e.el], 22, 1.2);
          this.ps.emit(W / 2, CARD_Y + 60, { count: 30, colors: ['#ffffff', RUNE_COLOR[e.el]], speed: [100, 260], life: [0.3, 0.8], shape: 'spark' });
          break;
        case 'sell':
          this.fl.add(W / 2, PART_Y - 8, `${PART_DEFS[e.kind].name} を売った +¥${e.gold}`, '#ffd84a', 16);
          break;
        case 'move':
          this.flash.hit(`p${e.to}`, now, 160);
          break;
        case 'reroll':
          this.fl.add(W / 2, CARD_Y - 10, `引き直し −¥${e.cost}`, '#cfd6e0', 15);
          break;
        case 'gold':
          this.fl.addSum(W - 150, 24, 'gold', e.n, '#ffd84a', 16, 0.9, 60, (v) => `+¥${v}`);
          break;
        case 'over': {
          const show = () => this.banners.pushUrgent(e.won ? '大将を倒した！ ランの勝ち' : '手数が尽きた… ランの終わり', e.won ? '#7dff9a' : '#ff6a6a', 'end', performance.now());
          if (this.anim && !this.anim.applied) this.anim.pending.push(show);
          else show();
          break;
        }
      }
    }
  }

  private applyImpact(a: Anim, now: number): void {
    if (a.applied) return;
    a.applied = true;
    const dmg = a.log.dmg;
    let k = 0;
    for (const h of a.log.hits) {
      const i = this.lastEnemies.findIndex((e) => e.id === h.id);
      const x = enemyX(i, this.lastEnemies.length);
      const prev = this.shown.get(h.id) ?? 0;
      this.shown.set(h.id, Math.max(0, prev - h.dmg));
      this.flash.hit(`e${h.id}`, now, 200);
      const big = Math.log10(Math.max(10, h.dmg));
      this.fl.add(x, ENEMY_Y - 70 - k * 4, `${fmt(h.dmg)}${h.weak ? ' 苦手!' : ''}`, h.weak ? '#ffe14a' : '#ffffff', Math.min(40, 14 + big * 5), 1.1);
      this.ps.emit(x, ENEMY_Y, { count: 10 + Math.round(big * 3), colors: [RUNE_COLOR[a.log.el], '#ffffff'], speed: [120, 320], life: [0.25, 0.6], size: [2, 5], shape: 'spark' });
      if (h.kill) {
        this.dying.set(h.id, now);
        this.ps.emit(x, ENEMY_Y, { count: 34, colors: ['#3a2a2a', '#8a2a2a', RUNE_COLOR[a.log.el], '#ffd84a'], speed: [90, 330], life: [0.5, 1.1], size: [3, 7], gravity: 420, floor: ENEMY_Y + 70 });
        this.ps.emit(x, ENEMY_Y, { count: 1, colors: ['#ffffff'], speed: [0, 0], life: [0.35, 0.35], size: [14, 14], shape: 'ring' });
      }
      k++;
    }
    this.shake.add(clamp01(0.12 + Math.log10(Math.max(10, dmg)) * 0.09));
    if (dmg > this.bigHit.v) this.bigHit = { v: dmg, at: now };
    if (a.log.kills >= 3) this.banners.push(`${a.log.kills} 体まとめて撃破！`, '#ffb347', 'kills', now);
    for (const f of a.pending) f();
    a.pending = [];
  }

  private lastEnemies: Enemy[] = [];

  hit(x: number, y: number, s: GameState): Hit {
    if (s.phase === 'battle') {
      for (let i = 0; i < s.hand.length; i++) {
        const up = s.picked.includes(i) ? 26 : 0;
        if (x >= cardX(i) && x <= cardX(i) + CARD_W && y >= CARD_Y - up && y <= CARD_Y - up + CARD_H) return { card: i };
      }
      for (let i = 0; i < s.enemies.length; i++) {
        const ex = enemyX(i, s.enemies.length);
        if (Math.abs(x - ex) < 70 && Math.abs(y - ENEMY_Y) < 90) return { enemy: i };
      }
      if (this.inBtn(x, y, 'cast')) return { btn: 'cast' };
      if (this.inBtn(x, y, 'discard')) return { btn: 'discard' };
    } else if (s.phase === 'shop') {
      for (let i = 0; i < s.offers.length; i++) {
        const r = this.offerRect(i);
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { offer: i };
      }
      const b = this.boostRect();
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { boost: true };
      if (this.inBtn(x, y, 'reroll')) return { btn: 'reroll' };
      if (this.inBtn(x, y, 'leave')) return { btn: 'leave' };
      if (this.inBtn(x, y, 'sell')) return { btn: 'sell' };
    }
    if (this.inBtn(x, y, 'left')) return { btn: 'left' };
    if (this.inBtn(x, y, 'right')) return { btn: 'right' };
    for (let i = 0; i < SLOTS; i++) if (x >= partX(i) && x <= partX(i) + PART_W && y >= PART_Y && y <= PART_Y + PART_H) return { part: i };
    return {};
  }

  private btnRect(id: string): { x: number; y: number; w: number; h: number } {
    switch (id) {
      case 'cast':
        return { x: W - 250, y: CARD_Y + CARD_H + 16, w: 120, h: 54 };
      case 'discard':
        return { x: W - 122, y: CARD_Y + CARD_H + 16, w: 106, h: 54 };
      case 'reroll':
        return { x: W - 270, y: 730, w: 120, h: 50 };
      case 'leave':
        return { x: W - 142, y: 730, w: 126, h: 50 };
      case 'sell':
        return { x: W - 400, y: 730, w: 118, h: 50 };
      case 'left':
        return { x: 50, y: PART_Y + 52, w: 72, h: 40 };
      case 'right':
        return { x: 128, y: PART_Y + 52, w: 72, h: 40 };
    }
    return { x: 0, y: 0, w: 0, h: 0 };
  }
  private inBtn(x: number, y: number, id: string): boolean {
    const r = this.btnRect(id);
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }
  /** 店の品の枠（v0.2.0: 貯めると品が 3〜5 つに増えるので、数に合わせて幅を割る） */
  private offerRect(i: number, n = this.lastOffers): { x: number; y: number; w: number; h: number } {
    const gap = 12;
    const w = Math.floor((760 - (n - 1) * gap) / n);
    return { x: 40 + i * (w + gap), y: 520, w, h: 196 };
  }
  private boostRect(): { x: number; y: number; w: number; h: number } {
    return { x: 812, y: 520, w: 160, h: 196 };
  }
  private lastOffers = 3;

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    this.ps.update(dt);
    this.fl.update(dt);
    this.shake.update(dt);
    if (s.wave !== this.lastWave) {
      this.lastWave = s.wave;
    }
    // 見せる HP の同期（撃っている途中の敵は当たるまで前の値）
    const a = this.anim;
    if (a && !a.applied && now >= a.impactAt) this.applyImpact(a, now);
    if (a && now > a.end) this.anim = null;
    for (const e of s.enemies) {
      if (!this.shown.has(e.id)) this.shown.set(e.id, e.max);
      if (!this.anim || this.anim.applied) {
        if ((this.shown.get(e.id) ?? 0) !== e.hp) this.shown.set(e.id, e.hp);
      }
    }
    if (!this.anim || this.anim.applied) this.lastEnemies = s.enemies;
    else if (!this.lastEnemies.length) this.lastEnemies = s.enemies;
    this.gold.update(s.gold, dt);

    ctx.fillStyle = '#0d1016';
    ctx.fillRect(0, 0, W, H);
    const sh = this.shake.offset(now, 12);
    ctx.save();
    ctx.translate(sh.x, sh.y);
    this.drawArena(s, now);
    this.drawEnemies(s, now);
    this.drawHero(s, now);
    this.drawVolley(now);
    this.ps.draw(ctx, 0, 0);
    ctx.restore();
    this.drawParts(s, now);
    this.drawFormula(s, now);
    // 撃つ絵が終わるまで店を出さない（波を倒した 1 撃を見せてから）
    if (s.phase === 'shop') {
      if (!this.anim || now > this.anim.end - 250) this.drawShop(s, now);
    } else this.drawHand(s, now);
    this.drawHud(s, now);
    this.fl.draw(ctx, 0, 0);
    this.drawBanner(now);
    this.drawLegendBar();
  }

  private drawArena(s: GameState, now: number): void {
    const ctx = this.ctx;
    const boss = s.boss;
    const g = ctx.createLinearGradient(0, ARENA_Y, 0, ARENA_Y + ARENA_H);
    g.addColorStop(0, boss ? '#1a0d18' : '#1b2230');
    g.addColorStop(0.7, boss ? '#2a1424' : '#2a3242');
    g.addColorStop(1, boss ? '#3a1a2a' : '#39414f');
    ctx.fillStyle = g;
    ctx.fillRect(0, ARENA_Y, W, ARENA_H);
    // 奥の石の壁
    for (let tx = 0; tx < W / 38 + 1; tx++) tileRock(ctx, tx * 38, ARENA_Y, 38, tx, 0, boss ? '#4a3040' : '#4a505c');
    // 床の石畳
    const fy = ENEMY_Y + 62;
    for (let tx = 0; tx < W / 38 + 1; tx++) for (let ty = 0; ty < 2; ty++) tileRock(ctx, tx * 38, fy + ty * 38, 38, tx, ty + 3, boss ? '#3a2a34' : '#555c68');
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, fy, W, 6);
    // 松明
    for (const tx of [40, W - 40]) drawCampfire(ctx, tx, ARENA_Y + 70, 30, now, 0.8);
    // 大将の波は暗く、松明と自分の手の明かりだけ
    if (boss) {
      this.light.draw(ctx, 0, ARENA_Y, W, ARENA_H, 0.5, '#12040e', [
        { x: 40, y: 70, r: 140, flicker: 0.2 },
        { x: W - 40, y: 70, r: 140, flicker: 0.2 },
        { x: HERO.x, y: HERO.y - ARENA_Y, r: 170, power: 0.9 },
        { x: W / 2 + 60, y: ENEMY_Y - ARENA_Y, r: 260, power: 0.6 },
      ], now);
    }
  }

  private drawEnemies(s: GameState, now: number): void {
    const ctx = this.ctx;
    const es = this.lastEnemies.length ? this.lastEnemies : s.enemies;
    const n = es.length;
    // 見込み（選んだ札で撃つと倒せる敵）
    let doom = new Set<number>();
    let pv = new Map<number, number>();
    if (s.preview && s.phase === 'battle' && (!this.anim || this.anim.applied)) {
      const clone = s.enemies.map((e) => ({ ...e }));
      const hits = applyDamage(clone, s.aim, s.preview.dmg, s.preview.el);
      doom = new Set(hits.filter((h) => h.kill).map((h) => h.id));
      pv = new Map(hits.map((h) => [h.id, h.dmg]));
    }
    es.forEach((e, i) => {
      const x = enemyX(i, n);
      const hp = this.shown.get(e.id) ?? e.hp;
      const d0 = this.dying.get(e.id);
      if (hp <= 0 && (d0 === undefined || now - d0 > 520)) {
        // 倒れた跡
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath();
        ctx.ellipse(x, ENEMY_Y + 56, 34, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      const dk = d0 !== undefined ? clamp01((now - d0) / 520) : 0;
      ctx.save();
      ctx.globalAlpha = 1 - dk;
      const fl = this.flash.level(`e${e.id}`, now, 200);
      const size = e.shape === 'boss' ? 150 : e.shape === 'brute' ? 112 : 96;
      drawShadow(ctx, x, ENEMY_Y + 56, size * 0.6);
      const bob = (now / 900 + i * 0.21) % 1;
      const atk = this.anim && !this.anim.applied && now > this.anim.volleyAt - 200 ? 0 : 0;
      if (e.shape === 'boss') drawBoss(ctx, x, ENEMY_Y - 4 + dk * 30, size, now, fl, Math.max(0, Math.sin(now / 700)) * 0.4, s.boss, -1);
      else drawEnemy(ctx, x, ENEMY_Y + dk * 30, size, e.shape as SpriteShape, ENEMY_COLOR[e.shape], -1, { bob, flash: fl, squash: fl * -0.2 - dk * 0.5, lunge: atk });
      ctx.restore();
      if (dk > 0) return;
      // HP の棒
      const bw = e.shape === 'boss' ? 200 : 120;
      const by = ENEMY_Y - size / 2 - 30;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - bw / 2 - 2, by - 2, bw + 4, 16);
      const k = clamp01(hp / e.max);
      ctx.fillStyle = k > 0.5 ? '#5bd46a' : k > 0.25 ? '#e8c84a' : '#e85a4a';
      ctx.fillRect(x - bw / 2, by, bw * k, 12);
      const pd = pv.get(e.id);
      if (pd) {
        const pk = clamp01(pd / e.max);
        ctx.fillStyle = `rgba(255,255,255,${0.45 + 0.25 * Math.sin(now / 120)})`;
        ctx.fillRect(x - bw / 2 + bw * Math.max(0, k - pk), by, bw * Math.min(k, pk), 12);
      }
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 3;
      const ht = `${fmt(Math.ceil(hp))}`;
      ctx.strokeText(ht, x, by + 6);
      ctx.fillText(ht, x, by + 6);
      // 苦手の印
      const wy = ENEMY_Y + 82;
      const match = s.preview && s.preview.el === e.weak && TUNE.weak;
      const pr = match ? 1 + 0.12 * Math.sin(now / 90) : 1;
      ctx.fillStyle = match ? 'rgba(255,230,80,0.35)' : 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      ctx.arc(x - 22, wy, 17 * pr, 0, Math.PI * 2);
      ctx.fill();
      if (TUNE.weak) drawElementGlyph(ctx, x - 22, wy, 11 * pr, e.weak, now);
      ctx.fillStyle = match ? '#ffe14a' : '#cfd6e0';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(TUNE.weak ? (match ? '苦手 ×2' : '苦手') : '', x - 2, wy);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#9aa3b2';
      ctx.textAlign = 'center';
      ctx.fillText(ENEMY_NAME[e.shape], x, ENEMY_Y + 108);
      if (doom.has(e.id)) {
        ctx.fillStyle = '#ff6a6a';
        ctx.font = 'bold 15px sans-serif';
        ctx.fillText('倒せる', x, by - 14);
      }
      if (s.phase === 'battle' && i === s.aim && e.hp > 0) hereMarker(ctx, x, by - 22, 22, now, '#ffd84a');
    });
  }

  private drawHero(s: GameState, now: number): void {
    const ctx = this.ctx;
    const sw = clamp01((now - this.swingAt + 260) / 260);
    const swing = now < this.swingAt + 200 ? (sw < 1 ? sw : 1 - clamp01((now - this.swingAt) / 200)) : 0;
    drawShadow(ctx, HERO.x, HERO.y + 52, 60);
    drawPlayer(ctx, HERO.x, HERO.y, 96, { face: 1, tool: 'sword', body: '#3b6fd6', swing, idle: now });
    // 手の上の印
    const el = s.preview ? s.preview.el : this.lastEl;
    const k = s.preview ? 1 : 0.4;
    ctx.save();
    ctx.globalAlpha = k;
    drawElementGlyph(ctx, HERO.x + 44, HERO.y - 50 + Math.sin(now / 300) * 4, 14, el, now);
    ctx.restore();
    if (s.over) {
      ctx.fillStyle = s.won ? '#7dff9a' : '#ff6a6a';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.won ? '勝ち' : '負け', HERO.x, HERO.y - 70);
    }
  }

  private drawVolley(now: number): void {
    const a = this.anim;
    if (!a || now < a.volleyAt || now > a.impactAt + 60) return;
    const ctx = this.ctx;
    const k = clamp01((now - a.volleyAt) / (a.impactAt - a.volleyAt));
    const es = this.lastEnemies;
    const n = Math.max(1, Math.min(9, Math.round(Math.log10(Math.max(10, a.log.dmg)) * 2)));
    const tgt = a.log.hits.length ? a.log.hits : [];
    for (let q = 0; q < n; q++) {
      const h = tgt[q % Math.max(1, tgt.length)];
      const i = h ? es.findIndex((e) => e.id === h.id) : 0;
      const tx = enemyX(Math.max(0, i), es.length);
      const ty = ENEMY_Y;
      const kk = clamp01(k * 1.15 - q * 0.04);
      const x = HERO.x + 40 + (tx - HERO.x - 40) * easeOutCubic(kk);
      const y = HERO.y - 40 + (ty - HERO.y + 40) * kk - Math.sin(kk * Math.PI) * (60 + q * 10);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = RUNE_COLOR[a.log.el];
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(x, y, 9 + Math.log10(Math.max(10, a.log.dmg)), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      ctx.arc(x, y, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (Math.random() < 0.5) this.ps.emit(x, y, { count: 1, colors: [RUNE_COLOR[a.log.el]], speed: [10, 40], life: [0.2, 0.4], size: [2, 4], shape: 'circle' });
    }
  }

  private drawParts(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#12151c';
    ctx.fillRect(0, PART_Y - 12, W, PART_H + 24);
    ctx.fillStyle = '#cfd6e0';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('部品の枠', 50, PART_Y + 14);
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#9aa3b2';
    ctx.fillText('左から順に効く → ( , . で移動)', 50, PART_Y + 34);
    // 選んだ部品を左へ
    const lb = this.btnRect('left');
    const canLeft = this.ui.selPart >= 1 && this.ui.selPart < s.parts.length;
    this.button(lb, '◀ 左', canLeft, this.ui.hover.btn === 'left');
    // v0.3.0: 右へも（v2 の見た目 3）
    const canRight = this.ui.selPart >= 0 && this.ui.selPart < s.parts.length - 1;
    this.button(this.btnRect('right'), '右 ▶', canRight, this.ui.hover.btn === 'right');
    const a = this.anim;
    const step = a && !a.applied ? Math.floor((now - a.t0) / a.stepMs) : -1;
    const curSlot = a && step >= 0 && step < a.log.steps.length ? a.log.steps[step].slot : -9;
    for (let i = 0; i < SLOTS; i++) {
      const x = partX(i);
      const p = s.parts[i];
      const hot = curSlot === i;
      const fl = this.flash.level(`p${i}`, now, 260);
      ctx.save();
      const lift = hot ? -8 : 0;
      ctx.translate(0, lift);
      ctx.fillStyle = p ? '#232835' : '#181b22';
      ctx.strokeStyle = p ? PART_CAT_COLOR[PART_DEFS[p.kind].cat] : '#2c313c';
      ctx.lineWidth = hot ? 4 : 2;
      ctx.setLineDash(p ? [] : [6, 5]);
      ctx.beginPath();
      ctx.roundRect(x, PART_Y, PART_W, PART_H, 10);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      // v0.3.0「今が背水」: 背水の印の枠が赤く脈打つ
      if (p && p.kind === 'lastCast' && this.backwater(s)) {
        const pulse = 0.5 + 0.5 * Math.sin(now / 140);
        ctx.save();
        ctx.shadowColor = '#ff7a3d';
        ctx.shadowBlur = 10 + 14 * pulse;
        ctx.strokeStyle = `rgba(255,122,61,${0.6 + 0.4 * pulse})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.roundRect(x - 2, PART_Y - 2, PART_W + 4, PART_H + 4, 12);
        ctx.stroke();
        ctx.restore();
        // 札を選んでいない時は枠の上に「今が背水」（選んでいる時は効き目の札に添える）
        if (!s.preview) {
          ctx.font = 'bold 15px sans-serif';
          ctx.textAlign = 'center';
          const tw = ctx.measureText('今が背水').width + 16;
          ctx.fillStyle = 'rgba(200,70,30,0.92)';
          ctx.beginPath();
          ctx.roundRect(x + PART_W / 2 - tw / 2, PART_Y - 24, tw, 20, 6);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillText('今が背水', x + PART_W / 2, PART_Y - 14);
          ctx.textAlign = 'left';
        }
      }
      if (this.ui.selPart === i) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.strokeRect(x - 4, PART_Y - 4, PART_W + 8, PART_H + 8);
      }
      if (p) {
        drawPartIcon(ctx, x + 8, PART_Y + 10, 52, p.kind, p.el, now);
        const d = PART_DEFS[p.kind];
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 15px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(d.name, x + 64, PART_Y + 20);
        ctx.font = 'bold 13px sans-serif';
        ctx.fillStyle = PART_CAT_COLOR[d.cat];
        ctx.fillText(d.cat === 'chip' ? '基礎 ＋' : d.cat === 'mult' ? '倍率 ＋' : d.cat === 'x' ? '倍率 ×' : 'お金', x + 64, PART_Y + 40);
        if (p.lv > 1) {
          ctx.fillStyle = '#ffd84a';
          ctx.fillText(`段 ${p.lv}`, x + 112, PART_Y + 40);
        }
        this.wrap(partText(p), x + 8, PART_Y + 70, PART_W - 14, 15, '#cfd6e0', 13);
        if (s.boss && TUNE.bossSleep && i === 0 && s.phase === 'battle') {
          ctx.fillStyle = 'rgba(20,10,30,0.65)';
          ctx.fillRect(x, PART_Y, PART_W, PART_H);
          ctx.fillStyle = '#ff9ad0';
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('眠り Zz', x + PART_W / 2, PART_Y + PART_H / 2);
        }
        // v0.2.0: 見込みの間、枠の上に「この部品が今どれだけ効くか」か「何が足りないか」
        if (!a && s.preview && s.phase === 'battle') {
          const k = s.preview.steps.findIndex((st) => st.slot === i);
          if (k > 0) {
            const st = s.preview.steps[k];
            const pv = s.preview.steps[k - 1];
            let tag = '';
            if (!st.on) tag = st.need ?? '条件なし';
            else if (st.mult !== pv.mult && d.cat === 'x') tag = `×${(st.mult / Math.max(1e-9, pv.mult)).toFixed(st.mult / pv.mult >= 10 ? 0 : 1)}`;
            else if (st.mult !== pv.mult) tag = `倍率 +${fmt(st.mult - pv.mult)}`;
            else if (st.chips !== pv.chips) tag = `基礎 +${fmt(st.chips - pv.chips)}`;
            if (st.on && p.kind === 'lastCast' && this.backwater(s)) tag = `今が背水 ${tag}`;
            if (tag) {
              ctx.font = 'bold 15px sans-serif';
              ctx.textAlign = 'center';
              const tw = ctx.measureText(tag).width + 16;
              ctx.fillStyle = st.on ? (d.cat === 'x' ? 'rgba(200,60,200,0.9)' : 'rgba(40,60,90,0.9)') : 'rgba(70,50,20,0.9)';
              ctx.beginPath();
              ctx.roundRect(x + PART_W / 2 - tw / 2, PART_Y - 28, tw, 22, 8);
              ctx.fill();
              ctx.fillStyle = st.on ? '#ffffff' : '#ffc14a';
              ctx.fillText(tag, x + PART_W / 2, PART_Y - 17);
            }
          }
        }
        if (hot && a) {
          const st = a.log.steps[step];
          ctx.fillStyle = st.on ? '#ffffff' : '#7a808c';
          ctx.font = 'bold 16px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(st.on ? '効いた！' : (st.need ?? '条件なし'), x + PART_W / 2, PART_Y - 16);
        }
      } else {
        ctx.fillStyle = '#4a505c';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('空き', x + PART_W / 2, PART_Y + PART_H / 2);
      }
      if (fl > 0) {
        ctx.fillStyle = `rgba(255,255,255,${fl * 0.5})`;
        ctx.fillRect(x, PART_Y, PART_W, PART_H);
      }
      ctx.restore();
    }
  }

  private drawFormula(s: GameState, now: number): void {
    const ctx = this.ctx;
    const y = PART_Y + PART_H + 40;
    const a = this.anim;
    let chips = 0;
    let mult = 0;
    let dmg = 0;
    let label = '';
    let live = false;
    if (a && now < a.end) {
      const step = Math.min(a.log.steps.length - 1, Math.floor((now - a.t0) / a.stepMs));
      const st = a.log.steps[Math.max(0, step)];
      chips = st.chips;
      mult = st.mult;
      dmg = now >= a.volleyAt ? a.log.dmg : Math.floor(chips * mult);
      label = now >= a.volleyAt ? `${ELS[a.log.el]}の斉射！` : st.label;
      live = true;
      // 飛ぶ札（手札から自分の手へ吸い込まれる）
      const fk = easeOutCubic(clamp01((now - a.t0 - 0) / 420));
      a.log.cards.forEach((c, k) => {
        const tx = HERO.x + 40 + k * 6;
        const ty = HERO.y - 40;
        const fx = a.from[k].x;
        const fy = a.from[k].y;
        const kk = clamp01(fk * 1.1 - k * 0.04);
        const x = fx + (tx - fx) * kk;
        const yy = fy + (ty - fy) * kk - Math.sin(kk * Math.PI) * 80;
        const sc = 1 - 0.7 * kk;
        if (kk >= 1) return;
        ctx.save();
        ctx.globalAlpha = 1 - kk * 0.6;
        drawRuneCard(ctx, x - 40 * sc, yy - 56 * sc, 80 * sc, 112 * sc, c.el, c.v, 0.6, now);
        ctx.restore();
      });
    } else if (s.preview && s.phase === 'battle') {
      chips = s.preview.chips;
      mult = s.preview.mult;
      dmg = s.preview.dmg;
      label = `見込み（${ELS[s.preview.el]}）`;
    }
    if (!chips && !live) {
      ctx.fillStyle = '#6a707c';
      ctx.font = '15px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.phase === 'shop' ? '店: 部品と鍛えを買う・貯めると利子（¥5 ごとに ¥1）と 次の店の品が増える（¥10 ごとに +1）' : '札を 1〜5 枚 選ぶと、1 撃 =（基礎）×（倍率）の見込みが出る', W / 2, y);
      return;
    }
    const pop = live && a && now < a.volleyAt ? 0.7 + 0.3 * easeOutBack(clamp01(((now - a.t0) % a.stepMs) / 120)) : 1;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 30px sans-serif';
    const t1 = fmt(chips);
    const t2 = mult >= 100 ? fmt(mult) : mult.toFixed(mult % 1 ? 1 : 0);
    const cx = W / 2;
    ctx.fillStyle = '#12151c';
    ctx.beginPath();
    ctx.roundRect(cx - 330, y - 26, 660, 52, 12);
    ctx.fill();
    ctx.fillStyle = PART_CAT_COLOR.chip;
    ctx.fillRect(cx - 320, y - 20, 170, 40);
    ctx.fillStyle = PART_CAT_COLOR.mult;
    ctx.fillRect(cx - 110, y - 20, 170, 40);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(t1, cx - 235, y + 1);
    ctx.save();
    ctx.translate(cx - 25, y + 1);
    ctx.scale(pop, pop);
    ctx.fillText(t2, 0, 0);
    ctx.restore();
    ctx.fillText('×', cx - 130, y + 1);
    ctx.fillText('=', cx + 82, y + 1);
    const big = Math.log10(Math.max(10, dmg));
    ctx.font = `bold ${Math.round(24 + big * 3)}px sans-serif`;
    ctx.fillStyle = live && a && now >= a.volleyAt ? '#ffe14a' : '#ffffff';
    ctx.fillText(fmt(dmg), cx + 200, y + 1);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText(label, cx, y - 36);
    // v0.2.0: 並べ替えると見込みがどう変わるか（加算を左・乗算を右に並べた時）
    if (!live && s.preview && s.parts.length > 1) {
      const order = { eco: 0, chip: 1, mult: 2, x: 3 } as const;
      const sorted = [...s.parts].sort((p, q) => order[PART_DEFS[p.kind].cat] - order[PART_DEFS[q.kind].cat]);
      const e = s.enemies[s.aim];
      const alt = evalCast(
        s.picked.map((i) => s.hand[i]),
        sorted,
        { castsLeft: s.castsLeft, discardsLeft: s.discardsLeft, gold: s.gold, boss: s.boss, lv: s.lv, aimWeak: e ? e.weak : 0, stoke: s.stoke },
        false,
      ).dmg;
      if (alt > s.preview.dmg * 1.01) {
        // 左の空き（「左へ」ボタンの下）に 2 行で出す（札が浮いても重ならない）
        ctx.textAlign = 'left';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillStyle = '#ffc14a';
        ctx.fillText(`並べ替えると ×${(alt / Math.max(1, s.preview.dmg)).toFixed(1)}`, 44, y - 8);
        ctx.font = '13px sans-serif';
        ctx.fillText(`加算→乗算の順で 1 撃 ${fmt(alt)}`, 44, y + 12);
      }
    }
    ctx.restore();
  }

  private drawHand(s: GameState, now: number): void {
    const ctx = this.ctx;
    for (let i = 0; i < s.hand.length; i++) {
      const c = s.hand[i];
      const picked = s.picked.includes(i);
      if (picked && !this.pickAt.has(c.id)) this.pickAt.set(c.id, now);
      if (!picked) this.pickAt.delete(c.id);
      const pk = picked ? easeOutBack(clamp01((now - (this.pickAt.get(c.id) ?? now)) / 160)) : 0;
      const hov = this.ui.hover.card === i ? 6 : 0;
      const x = cardX(i);
      const y = CARD_Y - pk * 26 - hov;
      drawRuneCard(ctx, x, y, CARD_W, CARD_H, c.el, c.v, pk, now, s.phase !== 'battle');
      ctx.fillStyle = '#6a707c';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(i + 1), x + CARD_W / 2, CARD_Y + CARD_H + 12);
    }
    const canCast = s.phase === 'battle' && s.picked.length > 0 && s.castsLeft > 0;
    this.button(this.btnRect('cast'), `撃つ (Enter)`, canCast, this.ui.hover.btn === 'cast', '#d04a2a');
    this.button(this.btnRect('discard'), `捨てる (X) ${s.discardsLeft}`, s.phase === 'battle' && s.picked.length > 0 && s.discardsLeft > 0, this.ui.hover.btn === 'discard');
    ctx.fillStyle = '#9aa3b2';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`山札 残り ${s.deckLeft} 枚 ｜ 1〜8: 札を選ぶ ｜ ←→ / 敵をクリック: 狙う（余りは右へ流れる）`, 40, CARD_Y + CARD_H + 44);
  }

  private drawShop(s: GameState, now: number): void {
    const ctx = this.ctx;
    this.lastOffers = Math.max(1, s.offers.length);
    const narrow = this.lastOffers > 3;
    ctx.fillStyle = 'rgba(14,16,22,0.96)';
    ctx.fillRect(0, 500, W, H - 500);
    s.offers.forEach((o, i) => {
      const r = this.offerRect(i);
      const d = PART_DEFS[o.kind];
      const can = !o.sold && s.gold >= o.cost && (s.parts.length < SLOTS || s.parts.some((p) => p.kind === o.kind && p.el === o.el));
      const merge = s.parts.some((p) => p.kind === o.kind && p.el === o.el);
      const hov = this.ui.hover.offer === i;
      ctx.save();
      ctx.globalAlpha = o.sold ? 0.3 : 1;
      ctx.fillStyle = hov && can ? '#2c3344' : '#20242f';
      ctx.strokeStyle = PART_CAT_COLOR[d.cat];
      ctx.lineWidth = hov ? 4 : 2;
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.stroke();
      const isz = narrow ? 48 : 70;
      const tx = r.x + isz + 18;
      drawPartIcon(ctx, r.x + 10, r.y + 12, isz, o.kind, o.el, now);
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${narrow ? 16 : 18}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(d.name, tx, r.y + 28);
      ctx.fillStyle = PART_CAT_COLOR[d.cat];
      ctx.font = `bold ${narrow ? 13 : 14}px sans-serif`;
      ctx.fillText(d.cat === 'chip' ? '基礎の加算' : d.cat === 'mult' ? '倍率の加算' : d.cat === 'x' ? '倍率の乗算' : 'お金', tx, r.y + 52);
      if (merge) {
        ctx.fillStyle = '#ffd84a';
        ctx.fillText(d.cat === 'x' && TUNE.xGeo ? '重なる（×が掛け算で増える）' : '重なる（段 +1）', r.x + 12, r.y + 80);
      }
      this.wrap(partText({ kind: o.kind, el: o.el, g: 0 }), r.x + 12, r.y + 108, r.w - 24, 18, '#dfe4ec', narrow ? 13 : 15);
      ctx.fillStyle = can ? '#ffd84a' : '#8a6a3a';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(o.sold ? '買った' : `¥${o.cost}`, r.x + r.w - 14, r.y + r.h - 22);
      ctx.fillStyle = '#6a707c';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${i + 1}: 買う`, r.x + 12, r.y + r.h - 18);
      ctx.restore();
    });
    // 鍛え
    const b = s.boost;
    const r = this.boostRect();
    if (b) {
      const can = !b.sold && s.gold >= b.cost;
      ctx.save();
      ctx.globalAlpha = b.sold ? 0.3 : 1;
      ctx.fillStyle = this.ui.hover.boost && can ? '#2c3344' : '#20242f';
      ctx.strokeStyle = '#e8e2d0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, 160, r.h, 12);
      ctx.fill();
      ctx.stroke();
      drawBoostIcon(ctx, r.x + 45, r.y + 10, 70, b.kind, b.el, now);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('鍛え', r.x + 80, r.y + 96);
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#dfe4ec';
      const t =
        b.kind === 'el' ? `${ELS[b.el]}の札 全部 数字 +3（今 +${3 * s.lv.el[b.el]}）` : b.kind === 'same' ? `同じ属性の倍率 +1（今 ×${1 + s.lv.same}）` : `連の倍率 +1（今 ×${1 + s.lv.run}）`;
      this.wrap(t, r.x + 10, r.y + 120, 140, 16, '#dfe4ec', 13);
      ctx.fillStyle = can ? '#ffd84a' : '#8a6a3a';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(b.sold ? '買った' : `¥${b.cost}`, r.x + 150, r.y + r.h - 20);
      ctx.fillStyle = '#6a707c';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('B: 買う', r.x + 10, r.y + r.h - 16);
      ctx.restore();
    }
    // 利子と次の波
    const st = TUNE.intStep;
    const intNow = TUNE.interest ? Math.min(TUNE.intCap, Math.floor(s.gold / st)) : 0;
    const toNext = intNow >= TUNE.intCap ? 0 : st - (s.gold % st);
    const ix = 990;
    ctx.fillStyle = '#ffd84a';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(TUNE.interest ? `貯めると 次の利子 +¥${intNow}` : '利子なし', ix, 540);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#cfd6e0';
    if (TUNE.interest) ctx.fillText(intNow >= TUNE.intCap ? '上限（¥25 以上は増えない）' : `あと ¥${toNext} で +¥${intNow + 1}`, ix, 566);
    if (TUNE.goldOffer) {
      // 貯めると次の店の品が増える（次の店に着いた時の手持ちで数える）
      const nextGold = s.gold + intNow + TUNE.reward;
      const n = offerCount(nextGold);
      ctx.fillStyle = n > TUNE.offers ? '#7dff9a' : '#cfd6e0';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`¥${TUNE.goldOffer} ごとに 店の品 +1 → 次の店 ${n} 品`, ix - 10, 614);
    }
    // ¥5 ごとの目盛り
    for (let k = 0; k < TUNE.intCap; k++) {
      ctx.fillStyle = k < intNow ? '#ffd84a' : '#3a3f4a';
      ctx.beginPath();
      ctx.arc(ix + 10 + k * 26, 596, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ff9a7a';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`次の波 ${s.wave + 2}${s.wave + 2 === s.waves ? '（大将）' : ''}: HP ${fmt(s.nextHp)}`, ix - 10, 644);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#9aa3b2';
    ctx.fillText(`手数 ${TUNE.casts} 回なら 1 撃 ${fmt(s.nextHp / TUNE.casts)} 要る`, ix - 10, 666);
    this.button(this.btnRect('reroll'), `引き直す (F) ¥${s.rerollCost}`, s.gold >= s.rerollCost, this.ui.hover.btn === 'reroll');
    this.button(this.btnRect('leave'), '次の波へ (Enter)', true, this.ui.hover.btn === 'leave', '#2a8a4a');
    const sp = s.parts[this.ui.selPart];
    this.button(this.btnRect('sell'), sp ? `売る +¥${Math.floor(sp.paid / 2)}` : '売る（枠を選ぶ）', !!sp, this.ui.hover.btn === 'sell');
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#0d1016';
    ctx.fillRect(0, 0, W, ARENA_Y);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = s.boss ? '#ff7a9a' : '#ffd84a';
    ctx.fillText(s.boss ? `大将の波 ${s.wave + 1}/${s.waves}` : `波 ${s.wave + 1}/${s.waves}`, 16, 24);
    // 波の進み（9 個の点）
    for (let w = 0; w < s.waves; w++) {
      ctx.fillStyle = w < s.metrics.wavesCleared ? '#7dff9a' : w === s.wave ? '#ffd84a' : '#3a3f4a';
      ctx.beginPath();
      ctx.arc(190 + w * 18, 24, w === s.waves - 1 ? 7 : 5, 0, Math.PI * 2);
      ctx.fill();
    }
    const left = s.enemies.reduce((a, e) => a + Math.max(0, this.shown.get(e.id) ?? e.hp), 0);
    ctx.fillStyle = '#ff9a7a';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(s.phase === 'battle' ? `残り HP ${fmt(left)} / ${fmt(s.waveHp)}` : `次 ${fmt(s.nextHp)}`, 370, 24);
    // 手数と捨て札
    ctx.fillStyle = '#cfd6e0';
    ctx.font = '15px sans-serif';
    ctx.fillText('手数', 620, 24);
    const backwater = this.backwater(s);
    for (let k = 0; k < TUNE.casts; k++) {
      ctx.fillStyle = k < s.castsLeft ? '#ff6a3d' : '#3a3f4a';
      ctx.beginPath();
      ctx.arc(668 + k * 22, 24, 8, 0, Math.PI * 2);
      ctx.fill();
      // v0.3.0「今が背水」: 最後の 1 つの玉が脈打つ
      if (backwater && k === 0) {
        const pulse = 0.5 + 0.5 * Math.sin(now / 140);
        ctx.strokeStyle = `rgba(255,140,60,${0.4 + 0.6 * pulse})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(668, 24, 11 + 3 * pulse, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText('捨て札', 770, 24);
    for (let k = 0; k < TUNE.discards; k++) {
      ctx.fillStyle = k < s.discardsLeft ? '#6cc8ff' : '#3a3f4a';
      ctx.fillRect(826 + k * 20, 16, 14, 16);
    }
    // v0.3.0 火種（捨てた札の枚数 → 次の 1 撃の倍率）
    if (s.phase === 'battle' && s.stoke > 0 && TUNE.stokeMul > 0) {
      ctx.fillStyle = '#ff9a3d';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`火種 ×${stokeX(s.stoke).toFixed(2)}`, 896, 24);
      const fl = 0.5 + 0.5 * Math.sin(now / 90);
      ctx.fillStyle = `rgba(255,${120 + 80 * fl},40,0.9)`;
      ctx.beginPath();
      ctx.ellipse(888, 26 - 2 * fl, 4, 7 + 2 * fl, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffd84a';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`¥${Math.round(this.gold.v ?? s.gold)}`, W - 16, 24);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#9aa3b2';
    ctx.fillText(`一番の 1 撃 ${fmt(s.metrics.maxHit)}`, W - 90, 24);
    if (now - this.bigHit.at < 1500 && this.bigHit.v > 0) {
      const k = 1 - (now - this.bigHit.at) / 1500;
      ctx.fillStyle = `rgba(255,225,74,${k})`;
      ctx.fillText('更新！', W - 230, 24);
    }
  }

  /** v0.3.0: 今が背水（戦いの最後の 1 手で、背水の印が眠っていない） */
  private backwater(s: GameState): boolean {
    if (s.phase !== 'battle' || s.castsLeft !== 1) return false;
    const j = s.parts.findIndex((p) => p.kind === 'lastCast');
    return j >= 0 && !(s.boss && TUNE.bossSleep && j === 0);
  }

  private drawBanner(now: number): void {
    const b = this.banners.get(now, 1900);
    if (!b) return;
    const ctx = this.ctx;
    const k = b.k;
    const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    // v0.3.0: 闘技場の上半分へ（枠の上の札にかぶらない）
    ctx.fillRect(0, BANNER_Y - 29, W, 58);
    ctx.translate(W / 2, BANNER_Y);
    ctx.scale(0.8 + 0.2 * a, 0.8 + 0.2 * a);
    ctx.fillStyle = b.b.color;
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.b.text + (b.b.n > 1 ? ` ×${b.b.n}` : ''), 0, 0);
    ctx.restore();
  }

  private drawLegendBar(): void {
    const ctx = this.ctx;
    const y = H - 22;
    ctx.fillStyle = 'rgba(13,16,22,0.9)';
    ctx.fillRect(0, y - 6, 760, 28);
    drawLegend(ctx, 10, y - 2, 18, [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { tool: 'sword', body: '#3b6fd6' }) },
      { label: '雑兵', draw: (c, x, yy, s) => drawEnemy(c, x + s / 2, yy + s / 2, s, 'grunt', ENEMY_COLOR.grunt) },
      { label: '走り屋', draw: (c, x, yy, s) => drawEnemy(c, x + s / 2, yy + s / 2, s, 'runner', ENEMY_COLOR.runner) },
      { label: '重兵', draw: (c, x, yy, s) => drawEnemy(c, x + s / 2, yy + s / 2, s, 'brute', ENEMY_COLOR.brute) },
      { label: '射手', draw: (c, x, yy, s) => drawEnemy(c, x + s / 2, yy + s / 2, s, 'archer', ENEMY_COLOR.archer) },
      { label: '火', draw: (c, x, yy, s) => drawElementGlyph(c, x + s / 2, yy + s / 2, s / 2, 0) },
      { label: '氷', draw: (c, x, yy, s) => drawElementGlyph(c, x + s / 2, yy + s / 2, s / 2, 1) },
      { label: '雷', draw: (c, x, yy, s) => drawElementGlyph(c, x + s / 2, yy + s / 2, s / 2, 2) },
      { label: '基礎＋', draw: (c, x, yy, s) => ((c.fillStyle = PART_CAT_COLOR.chip), c.fillRect(x + 2, yy + 2, s - 4, s - 4)) },
      { label: '倍率＋', draw: (c, x, yy, s) => ((c.fillStyle = PART_CAT_COLOR.mult), c.fillRect(x + 2, yy + 2, s - 4, s - 4)) },
      { label: '倍率×', draw: (c, x, yy, s) => ((c.fillStyle = PART_CAT_COLOR.x), c.fillRect(x + 2, yy + 2, s - 4, s - 4)) },
    ]);
  }

  private button(r: { x: number; y: number; w: number; h: number }, text: string, on: boolean, hov: boolean, color = '#3a4458'): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = on ? 1 : 0.4;
    ctx.fillStyle = hov && on ? '#ffffff' : color;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y + (hov && on ? 2 : 0), r.w, r.h, 10);
    ctx.fill();
    ctx.fillStyle = hov && on ? '#111' : '#fff';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, r.x + r.w / 2, r.y + r.h / 2 + (hov && on ? 2 : 0));
    ctx.restore();
  }

  private wrap(t: string, x: number, y: number, w: number, lh: number, color: string, size: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let line = '';
    let yy = y;
    for (const ch of t) {
      if (ctx.measureText(line + ch).width > w && line) {
        ctx.fillText(line, x, yy);
        line = ch;
        yy += lh;
      } else line += ch;
    }
    if (line) ctx.fillText(line, x, yy);
  }
}
