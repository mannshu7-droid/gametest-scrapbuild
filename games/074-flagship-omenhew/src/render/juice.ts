/**
 * 共通の「手触り」部品（2026-12-02 新規）。描画だけで使う（core は触らない＝決定論はそのまま）。
 * 各ゲームの `src/render/juice.ts` にコピーして使う。改良したらこのテンプレートへ戻す（次のゲームが受け継ぐ）。
 *
 * 前提: ロジックは 10tps で進み、描画は requestAnimationFrame（60fps 前後）で回す。
 *   - Interp: 1tick で1マス飛ぶ位置を、次の tick までの間なめらかに動かす（歩きの補間）
 *   - Particles: 掘った破片・撃破の火花・雨粒・土煙
 *   - Floaters: ダメージ・お金・「+1段」などの数字のポップ
 *   - Shake: 画面の揺れ（trauma 方式: 足し込み、二乗で効き、時間で減る）
 *   - Flash: 被弾した物を一瞬白くする
 *   - Light: 夜の暗さと、明かり（自分のランプ・拠点の灯・塔）の穴
 * 座標はすべて「ワールドのピクセル」（タイル×TILE_PX）。描く時にカメラの左端を引く。
 */

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInOutSine = (t: number): number => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
export const easeOutBack = (t: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp01(t);
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

/** 描画だけで使う軽い乱数（ロジックの乱数とは別。見た目のばらつき用） */
let seedFx = 1234567;
export function fxRand(): number {
  seedFx = (seedFx * 1664525 + 1013904223) >>> 0;
  return seedFx / 4294967296;
}
const rr = (a: number, b: number) => a + (b - a) * fxRand();

// ─────────────── 位置の補間 ───────────────

interface Track {
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  t0: number;
  /** 最後に動いた時刻（歩きのアニメの位相に使う） */
  moving: number;
  face: number;
}

/**
 * key ごとに「前の位置→今の位置」を dur ミリ秒かけて動かす。2マス以上の跳び（ワープ・救助）は補間しない。
 * 返り値の walk は 0〜1（動いている間だけ進む歩きの位相）、face は左右の向き（-1/1）
 */
export class Interp {
  private m = new Map<string | number, Track>();
  constructor(public dur = 100, public jump = 2.5) {}
  get(key: string | number, x: number, y: number, now: number): { x: number; y: number; walk: number; moving: boolean; face: number } {
    let t = this.m.get(key);
    if (!t) {
      t = { fx: x, fy: y, tx: x, ty: y, t0: now, moving: -1e9, face: 1 };
      this.m.set(key, t);
    }
    if (t.tx !== x || t.ty !== y) {
      const k = clamp01((now - t.t0) / this.dur);
      const cx = lerp(t.fx, t.tx, k);
      const cy = lerp(t.fy, t.ty, k);
      const far = Math.abs(x - cx) > this.jump || Math.abs(y - cy) > this.jump;
      if (x !== t.tx) t.face = x > t.tx ? 1 : -1;
      t.fx = far ? x : cx;
      t.fy = far ? y : cy;
      t.tx = x;
      t.ty = y;
      t.t0 = now;
      t.moving = now;
    }
    const k = easeInOutSine((now - t.t0) / this.dur);
    const moving = now - t.moving < this.dur * 1.6;
    return { x: lerp(t.fx, t.tx, k), y: lerp(t.fy, t.ty, k), walk: moving ? ((now - t.moving) / (this.dur * 2)) % 1 : 0, moving, face: t.face };
  }
  /** 今の state に居ない key を消す（撃破・消滅） */
  keep(keys: Iterable<string | number>): void {
    const s = new Set(keys);
    for (const k of this.m.keys()) if (!s.has(k)) this.m.delete(k);
  }
}

/** なめらかに追うカメラ（指数で寄る）。target が大きく跳んだら即座に合わせる */
export class SmoothValue {
  v: number | null = null;
  constructor(public rate = 10, public snap = 6) {}
  update(target: number, dt: number): number {
    if (this.v === null || Math.abs(target - this.v) > this.snap) this.v = target;
    else this.v += (target - this.v) * (1 - Math.exp(-this.rate * dt));
    return this.v;
  }
}

// ─────────────── 粒子 ───────────────

export type ParticleShape = 'square' | 'circle' | 'spark' | 'drop' | 'ring' | 'smoke';
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  shape: ParticleShape;
  g: number;
  drag: number;
  spin: number;
  rot: number;
  floor: number | null;
}
export interface EmitOpts {
  count?: number;
  colors?: string[];
  speed?: [number, number];
  /** 飛ぶ向き（ラジアン）と広がり。省略で全方向 */
  angle?: number;
  spread?: number;
  life?: [number, number];
  size?: [number, number];
  gravity?: number;
  drag?: number;
  shape?: ParticleShape;
  /** この y（ワールドpx）で跳ねて止まる（床） */
  floor?: number | null;
  /** 出る場所のばらつき（px） */
  jitter?: number;
}

export class Particles {
  private ps: Particle[] = [];
  constructor(public cap = 900) {}
  /** 2026-12-15（056 v0.2.0）: 場面が変わる時（次の降下・次の波）に前の粒子を消す */
  clear(): void {
    this.ps = [];
  }
  emit(x: number, y: number, o: EmitOpts = {}): void {
    const n = o.count ?? 8;
    const cols = o.colors ?? ['#ffffff'];
    for (let i = 0; i < n; i++) {
      if (this.ps.length >= this.cap) this.ps.shift();
      const a = o.angle !== undefined ? o.angle + rr(-(o.spread ?? Math.PI), o.spread ?? Math.PI) : rr(0, Math.PI * 2);
      const sp = rr(...(o.speed ?? [40, 160]));
      const life = rr(...(o.life ?? [0.3, 0.7]));
      const j = o.jitter ?? 0;
      this.ps.push({
        x: x + rr(-j, j),
        y: y + rr(-j, j),
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life,
        max: life,
        size: rr(...(o.size ?? [2, 4])),
        color: cols[Math.floor(fxRand() * cols.length)],
        shape: o.shape ?? 'square',
        g: o.gravity ?? 420,
        drag: o.drag ?? 1.5,
        spin: rr(-8, 8),
        rot: rr(0, Math.PI),
        floor: o.floor ?? null,
      });
    }
  }
  update(dt: number): void {
    for (const p of this.ps) {
      p.life -= dt;
      p.vy += p.g * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      p.vy *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      if (p.floor !== null && p.y > p.floor) {
        p.y = p.floor;
        p.vy *= -0.35;
        p.vx *= 0.6;
        p.spin *= 0.5;
      }
    }
    this.ps = this.ps.filter((p) => p.life > 0);
  }
  draw(ctx: CanvasRenderingContext2D, camX: number, camY = 0): void {
    ctx.save();
    for (const p of this.ps) {
      const k = clamp01(p.life / p.max);
      const x = p.x - camX;
      const y = p.y - camY;
      ctx.globalAlpha = p.shape === 'smoke' ? k * 0.45 : Math.min(1, k * 1.6);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = p.color;
      switch (p.shape) {
        case 'circle':
          ctx.beginPath();
          ctx.arc(x, y, p.size * (0.5 + 0.5 * k), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'smoke':
          ctx.beginPath();
          ctx.arc(x, y, p.size * (1.8 - k), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'ring':
          ctx.lineWidth = Math.max(1, p.size * 0.4 * k);
          ctx.beginPath();
          ctx.arc(x, y, p.size * (1 + (1 - k) * 4), 0, Math.PI * 2);
          ctx.stroke();
          break;
        case 'spark': {
          ctx.lineWidth = Math.max(1, p.size * 0.5);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - p.vx * 0.04, y - p.vy * 0.04);
          ctx.stroke();
          break;
        }
        case 'drop':
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - p.vx * 0.025, y - p.vy * 0.025);
          ctx.stroke();
          break;
        default:
          ctx.translate(x, y);
          ctx.rotate(p.rot);
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
    ctx.restore();
  }
  get count(): number {
    return this.ps.length;
  }
}

// ─────────────── 数字のポップ ───────────────

interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  t: number;
  max: number;
  size: number;
  /** addMerge で使う元の字と数 */
  base?: string;
  n?: number;
  /** addSum で足した値と字の形 */
  sum?: number;
  fmt?: (v: number) => string;
}
export class Floaters {
  private fs: Floater[] = [];
  /** 2026-12-15（056 v0.2.0）: 場面が変わる時に前の数字を消す（早送りで前の降下の字が残らない） */
  clear(): void {
    this.fs = [];
  }
  add(x: number, y: number, text: string, color = '#fff', size = 14, life = 0.9): void {
    // 同じ所に重なったら少しずらす
    const near = this.fs.filter((f) => Math.abs(f.x - x) < 20 && f.t < 0.3).length;
    this.fs.push({ x: x + near * 6, y: y - near * 10, text, color, t: 0, max: life, size });
    if (this.fs.length > 60) this.fs.shift();
  }
  /**
   * 2026-12-09（052 v0.1.0、051-final の持ち越し）: 同じ字が近く（r px 以内）で続いたら1つにまとめて「字 ×n」にする（大群で字が重ならない）。
   * まとめた時は少し大きくして寿命を延ばす
   */
  addMerge(x: number, y: number, text: string, color = '#fff', size = 14, life = 0.9, r = 70): void {
    const f = this.fs.find((q) => q.base === text && q.t < q.max * 0.6 && Math.abs(q.x - x) < r && Math.abs(q.y - y) < r);
    if (!f) {
      this.add(x, y, text, color, size, life);
      const g = this.fs[this.fs.length - 1];
      g.base = text;
      g.n = 1;
      return;
    }
    f.n = (f.n ?? 1) + 1;
    f.text = `${text} ×${f.n}`;
    f.size = Math.min(size * 1.8, size + f.n * 0.6);
    f.t = Math.min(f.t, f.max * 0.2);
  }
  /**
   * 2026-12-13（054 v0.3.0）: 近く（r px 以内）に出た同じ種類（key）の数を「足して」1つの字にする（大波の 12・13・12… を「-340」1つに）。
   * 足すたびに少し大きくし、寿命を延ばす。fmt で字の形を決める（既定は数だけ）
   */
  addSum(x: number, y: number, key: string, v: number, color = '#fff', size = 12, life = 0.7, r = 60, fmt: (v: number) => string = (q) => `${Math.round(q)}`): void {
    const k = 'sum:' + key;
    const f = this.fs.find((q) => q.base === k && q.t < q.max * 0.6 && Math.abs(q.x - x) < r && Math.abs(q.y - y) < r);
    if (!f) {
      this.add(x, y, fmt(v), color, size, life);
      const g = this.fs[this.fs.length - 1];
      g.base = k;
      g.sum = v;
      g.n = 1;
      g.fmt = fmt;
      return;
    }
    f.sum = (f.sum ?? 0) + v;
    f.n = (f.n ?? 1) + 1;
    f.text = (f.fmt ?? fmt)(f.sum);
    f.size = Math.min(size * 1.9, size + Math.sqrt(f.n) * 1.2);
    f.t = Math.min(f.t, f.max * 0.2);
  }
  update(dt: number): void {
    for (const f of this.fs) f.t += dt;
    this.fs = this.fs.filter((f) => f.t < f.max);
  }
  /** 画面上の帯（節目の帯の文字など）。この間に入る数字は帯の下へ逃がす（2026-12-03 046 v0.3.0） */
  avoid: { y0: number; y1: number } | null = null;
  draw(ctx: CanvasRenderingContext2D, camX: number, camY = 0): void {
    ctx.save();
    ctx.textAlign = 'center';
    let below = 0;
    // 2026-12-06（049 v0.2.0）: 同じ所に重なる数字は、先に出た字の上へ1行ずつ積む（拠点のまわりで字が重ならない）
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const f of this.fs) {
      const k = f.t / f.max;
      const pop = k < 0.18 ? easeOutBack(k / 0.18) : 1;
      const rise = easeOutCubic(k) * 26;
      let sy = f.y - camY - rise;
      // 帯と重なるなら帯のすぐ下へ並べる（上へ逃がすと帯の上を横切るので、下に置いて浮き上がりを止める）
      const av = this.avoid;
      if (av && sy > av.y0 - f.size * 0.4 && sy - f.size < av.y1) {
        sy = av.y1 + f.size + 2 + below;
        below += f.size + 4;
      }
      ctx.font = `bold ${Math.round(f.size * (0.6 + 0.4 * pop))}px sans-serif`;
      const hw = ctx.measureText(f.text).width / 2 + 2;
      const fx = f.x - camX;
      for (let tries = 0; tries < 5; tries++) {
        const hit = placed.find((r) => fx + hw > r.x0 && fx - hw < r.x1 && sy > r.y0 && sy - f.size < r.y1);
        if (!hit) break;
        sy = hit.y0 - 1;
      }
      // 2026-12-13（054 v0.3.0）: 上へ積んだ結果が帯に入ったら、帯の下へ並べ直す（大波で帯の上に数字が積もらない）
      if (av && sy > av.y0 - f.size * 0.4 && sy - f.size < av.y1) {
        sy = av.y1 + f.size + 2 + below;
        below += f.size + 4;
      }
      placed.push({ x0: fx - hw, x1: fx + hw, y0: sy - f.size, y1: sy + 1 });
      ctx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(f.text, f.x - camX, sy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x - camX, sy);
    }
    ctx.restore();
  }
}

// ─────────────── 画面の揺れ・フラッシュ ───────────────

export class Shake {
  trauma = 0;
  add(v: number): void {
    this.trauma = Math.min(1, this.trauma + v);
  }
  update(dt: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
  }
  /** 今の揺れのずれ（px）。max は最大のずれ */
  offset(now: number, max = 10): { x: number; y: number } {
    const a = this.trauma * this.trauma * max;
    return { x: a * Math.sin(now * 0.061 + 1.3) * Math.cos(now * 0.023), y: a * Math.sin(now * 0.047 + 0.4) * Math.cos(now * 0.031 + 2) };
  }
}

/** key ごとの「白く光る残り時間」（被弾・作業完了） */
export class Flash {
  private m = new Map<string | number, number>();
  hit(key: string | number, now: number, ms = 120): void {
    this.m.set(key, now + ms);
  }
  /** 0〜1（1＝今光った） */
  level(key: string | number, now: number, ms = 120): number {
    const u = this.m.get(key);
    if (u === undefined) return 0;
    const left = u - now;
    if (left <= 0) {
      this.m.delete(key);
      return 0;
    }
    return clamp01(left / ms);
  }
}

// ─────────────── 夜の明かり ───────────────

export interface LightSpot {
  x: number;
  y: number;
  r: number;
  /** 0〜1（1＝完全に明るい） */
  power?: number;
  /** ゆらぎ（篝火・松明） */
  flicker?: number;
}
/**
 * 暗さ darkness（0〜1）の幕を張り、明かりの所だけ丸く抜く。別のキャンバスで作って重ねる（本体の絵を消さない）
 */
export class Light {
  private cv: HTMLCanvasElement | null = null;
  /**
   * scale: 明かりの幕を作る解像度（2026-12-09 052 v2: 0.5 で画素が1/4。明かりはぼかしなので拡大しても見た目は同じ、
   * GPU の無い端末・大波で fps が落ちない）。幕は普通のキャンバス（OffscreenCanvas からの重ねはソフト描画で重かった）
   */
  constructor(public scale = 0.5) {}
  draw(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, darkness: number, tint: string, spots: LightSpot[], now: number): void {
    if (darkness <= 0.01) return;
    const k = this.scale;
    const cw = Math.max(1, Math.round(w * k));
    const ch = Math.max(1, Math.round(h * k));
    if (!this.cv || this.cv.width !== cw || this.cv.height !== ch) {
      this.cv = Object.assign(document.createElement('canvas'), { width: cw, height: ch });
    }
    const c = this.cv.getContext('2d') as CanvasRenderingContext2D;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, cw, ch);
    c.fillStyle = tint;
    c.globalAlpha = darkness;
    c.fillRect(0, 0, cw, ch);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'destination-out';
    for (const s of spots) {
      const fl = s.flicker ? 1 + Math.sin(now * 0.013 + s.x) * s.flicker * 0.5 + Math.sin(now * 0.031 + s.y) * s.flicker * 0.5 : 1;
      const r = s.r * fl * k;
      const sx = s.x * k;
      const sy = s.y * k;
      // 049 final: 補間・カメラが1フレームだけ NaN になると createRadialGradient が例外を投げて描画が止まるので、その明かりだけ飛ばす
      if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(r) || r <= 0) continue;
      const g = c.createRadialGradient(sx, sy, r * 0.15, sx, sy, r);
      g.addColorStop(0, `rgba(0,0,0,${s.power ?? 1})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(sx - r, sy - r, r * 2, r * 2);
    }
    c.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.cv, x, y, w, h);
  }
}

// ─────────────── 時間の管理 ───────────────

/**
 * 2026-12-02（045 3回目）: マスを光る枠で囲む（値打ちのあるタイル・危ないタイルを「掘る前に」見せる）。
 * pulse は 0〜1（例: 0.5+0.5*sin(now/260)）。dashed なら予告（まだ効いていない）として点線で薄く
 */
export function glowFrame(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, pulse: number, dashed = false): void {
  ctx.save();
  if (dashed) {
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = color;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  } else {
    ctx.shadowColor = color;
    ctx.shadowBlur = 6 + 8 * clamp01(pulse);
    ctx.globalAlpha = 0.55 + 0.4 * clamp01(pulse);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
  }
  ctx.restore();
}

/**
 * 2026-12-02（045 3回目）: 足跡（泥・雪・血など、歩いた跡が数秒残って消える）。
 * step(x, y, now) を毎フレーム呼ぶと minGap マス進むごとに左右交互の跡を足す。draw で世界座標→画面の関数を渡して描く
 */
export class Footprints {
  private list: { x: number; y: number; at: number; side: number }[] = [];
  constructor(private life = 4000, private max = 40, private minGap = 0.45) {}
  step(x: number, y: number, now: number): void {
    const last = this.list[this.list.length - 1];
    if (last && Math.abs(last.x - x) <= this.minGap && Math.abs(last.y - y) <= this.minGap) return;
    this.list.push({ x, y, at: now, side: last ? -last.side : 1 });
    if (this.list.length > this.max) this.list.shift();
  }
  draw(ctx: CanvasRenderingContext2D, now: number, toScreen: (x: number, y: number) => { x: number; y: number }, rgb = '74,52,34', size = 3.2): void {
    this.list = this.list.filter((m) => now - m.at < this.life);
    for (const m of this.list) {
      const a = 1 - (now - m.at) / this.life;
      const p = toScreen(m.x, m.y);
      ctx.fillStyle = `rgba(${rgb},${0.55 * a})`;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + m.side * 3, size, size * 0.56, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * 固定の tick（ロジック）と可変の描画をつなぐループ。step() はロジックを1tick進め、draw(alpha, dt, now) を毎フレーム呼ぶ。
 * タブが裏に回って戻った時に tick を溜め込みすぎない（最大 maxCatchUp tick）
 */
export function startLoop(opts: { tickMs: number; step: () => void; draw: (dt: number, now: number) => void; paused?: () => boolean; maxCatchUp?: number }): void {
  let last = performance.now();
  let acc = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!opts.paused?.()) {
      acc += dt * 1000;
      let n = 0;
      while (acc >= opts.tickMs && n < (opts.maxCatchUp ?? 5)) {
        opts.step();
        acc -= opts.tickMs;
        n++;
      }
      if (n >= (opts.maxCatchUp ?? 5)) acc = 0;
    }
    opts.draw(dt, now);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * 2026-12-03（046 v0.2.0）: 日暮れの縁。k=0〜1 で、まん中は明るいまま縁が橙→紺に沈む（「もうすぐ日が終わる」を色で知らせる）
 */
export function duskVignette(ctx: CanvasRenderingContext2D, w: number, h: number, k: number): void {
  if (k <= 0) return;
  const r = Math.max(w, h);
  const g = ctx.createRadialGradient(w / 2, h / 2, r * 0.17, w / 2, h / 2, r * 0.66);
  g.addColorStop(0, 'rgba(255,140,60,0)');
  g.addColorStop(0.6, `rgba(230,110,50,${0.22 * k})`);
  g.addColorStop(1, `rgba(30,20,60,${0.55 * k})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/**
 * 2026-12-03（046 v0.2.0）: 「自分はここ」の印。雨・煙・暗がりで人の形が埋もれる時に、足元の明るい輪と頭上の弾む三角を出す。
 * cx は人の中心、foot は足元の y、size は1マスの大きさ
 */
export function hereMarker(ctx: CanvasRenderingContext2D, cx: number, foot: number, size: number, now: number, color = '#ffd84a'): void {
  ctx.save();
  const g = ctx.createRadialGradient(cx, foot - size * 0.45, 2, cx, foot - size * 0.45, size * 0.9);
  g.addColorStop(0, 'rgba(255,240,200,0.35)');
  g.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - size, foot - size * 1.4, size * 2, size * 1.6);
  ctx.strokeStyle = 'rgba(255,230,150,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, foot - 1, size * 0.42, size * 0.13, 0, 0, Math.PI * 2);
  ctx.stroke();
  const my = foot - size - 14 + Math.sin(now / 180) * 2;
  ctx.fillStyle = color;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 6, my - 7);
  ctx.lineTo(cx + 6, my - 7);
  ctx.lineTo(cx, my);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// ─────────────── 2026-12-11（054 v0.1.0、053-final の持ち越し）: 節目の帯を1本ずつ ───────────────

export interface QueuedBanner {
  text: string;
  color: string;
  key: string;
  n: number;
  t0: number;
  /** 列に入った時刻（ms、古い帯を捨てる時に見る） */
  at?: number;
  /** 急ぎの帯（pushUrgent）。急ぎでない帯に押しのけられない */
  urgent?: boolean;
}

/**
 * 節目の帯の列: 同時に1本だけ出し、後の物は待たせる。同じ key の帯は「×n」で1本に合流する（表示中でも待ちでも）。
 * 待ちが多い時は1本の時間を縮める（×16 の観戦で遅れない）
 */
export class BannerQueue {
  cur: QueuedBanner | null = null;
  private wait: QueuedBanner[] = [];
  /** at: 古さを測る時計（省略で now。早送りする画面はゲームの時刻 tick×100 を渡す） */
  push(text: string, color: string, key = text, now = 0, at = now): void {
    if (this.cur && this.cur.key === key && key !== text) {
      this.cur.n++;
      this.cur.text = text;
      this.cur.t0 = Math.max(this.cur.t0, now - 300);
      return;
    }
    const w = this.wait.find((b) => b.key === key && key !== text);
    if (w) {
      w.n++;
      w.text = text;
      w.at = at;
      return;
    }
    this.wait.push({ text, color, key, n: 1, t0: 0, at });
    if (this.wait.length > 6) this.wait.shift();
  }
  /**
   * 場面が変わった時に、前の場面の帯を下ろす（2027-01-01、073 v0.2.0）。pred が true の帯（表示中・待ち）を捨てる。
   * 例: 日が変わったら「あと 5 秒！」や「倉庫が満杯」を下ろす（売る日のパネルの上に残さない）
   */
  dropIf(pred: (key: string) => boolean): void {
    if (this.cur && this.cur.key !== 'end' && pred(this.cur.key)) this.cur = null;
    this.wait = this.wait.filter((b) => b.key === 'end' || !pred(b.key));
  }
  /**
   * 今出す帯と、出てからの割合（0〜1）。dur は1本の長さ（ms）。
   * maxAge（ms、2026-12-11）: 列で待つ間にこれより古くなった帯は捨てる（×16 の早送りで1分前の帯が出続けない）。
   * 一番新しい1本と key が 'end' の帯は捨てない
   */
  get(now: number, dur = 2200, maxAge = 0, atNow = now, curMaxAge = 0): { b: QueuedBanner; k: number } | null {
    if (maxAge > 0 && this.wait.length > 1) {
      const last = this.wait[this.wait.length - 1];
      this.wait = this.wait.filter((b) => b === last || b.key === 'end' || atNow - (b.at ?? atNow) <= maxAge);
    }
    // curMaxAge（2026-12-30、071 v0.2.0）: 表示中の帯も、ゲームの時刻で curMaxAge より古くなったら下ろす
    // （早送り・AIP で一気に進めた時、何十秒も前の段の帯が出続けない。'end' は下ろさない）
    if (curMaxAge > 0 && this.cur && this.cur.key !== 'end' && atNow - (this.cur.at ?? atNow) > curMaxAge) this.cur = null;
    if (curMaxAge > 0 && this.wait.length) this.wait = this.wait.filter((b, i) => i === this.wait.length - 1 || b.key === 'end' || atNow - (b.at ?? atNow) <= curMaxAge);
    // 急ぎの帯（pushUrgent）は列が長くても縮めない
    const dOf = (b: QueuedBanner) => (this.wait.length > 2 && !b.urgent ? dur * 0.55 : dur);
    if (this.cur && now - this.cur.t0 >= dOf(this.cur)) this.cur = null;
    if (!this.cur && this.wait.length) {
      this.cur = this.wait.shift()!;
      this.cur.t0 = now;
    }
    if (!this.cur) return null;
    return { b: this.cur, k: (now - this.cur.t0) / dOf(this.cur) };
  }
  /**
   * 急ぎの帯（2026-12-29、070 v0.2.0）: 列の先頭に割り込み、今出ている急ぎでない帯を押しのける。
   * 群れの予告・波のように「今すぐ見せないと遅い」知らせが、出張所を置いた等の帯の後に回らないようにする
   */
  pushUrgent(text: string, color: string, key = text, now = 0, at = now): void {
    this.wait = this.wait.filter((b) => b.key !== key);
    const b: QueuedBanner = { text, color, key, n: 1, t0: 0, at, urgent: true };
    if (this.cur && !this.cur.urgent) {
      this.wait.unshift(this.cur);
      this.cur.t0 = 0;
      this.cur = null;
    }
    const i = this.wait.findIndex((w) => !w.urgent);
    if (i < 0) this.wait.push(b);
    else this.wait.splice(i, 0, b);
  }
  /** key の帯を捨てる（表示中・待ちとも）。例: 前触れの帯は本番の予告が来たら古い知らせなので捨てる（066 v0.3.0） */
  drop(key: string): void {
    if (this.cur && this.cur.key === key) this.cur = null;
    this.wait = this.wait.filter((b) => b.key !== key);
  }
  clear(): void {
    this.cur = null;
    this.wait = [];
  }
}

/**
 * 2027-01-01（073 v0.3.0）: 発表の溜め。start(target, now, lo, hi) から dur ms は数字が lo〜hi を回り（初めは速く、だんだん遅く）、
 * 最後に target で止まる。止まった直後 400ms は landed(now) が 1→0（弾ませる・光らせる）。cancel() で即座に止める（早送りで次の場面が来た時）
 */
export class RollReveal {
  private at = -1e9;
  private target = 0;
  private lo = 0;
  private hi = 1;
  private dur = 800;
  start(target: number, now: number, lo: number, hi: number, dur = 800): void {
    this.at = now;
    this.target = target;
    this.lo = lo;
    this.hi = hi;
    this.dur = dur;
  }
  cancel(): void {
    this.at = -1e9;
  }
  active(now: number): boolean {
    return now - this.at >= 0 && now - this.at < this.dur;
  }
  /** 今見せる値（回っている間は擬似乱数、止まったら target） */
  value(now: number, fallback: number): number {
    if (this.at < -1e8) return fallback;
    if (!this.active(now)) return this.target;
    const k = (now - this.at) / this.dur;
    const step = Math.floor(Math.sqrt(k) * 16);
    const r = Math.abs(Math.sin(step * 12.9898 + this.at * 0.001) * 43758.5453) % 1;
    return this.lo + (this.hi - this.lo) * r;
  }
  landed(now: number): number {
    if (this.at < -1e8) return 0;
    const d = now - this.at - this.dur;
    return d >= 0 && d < 400 ? 1 - d / 400 : 0;
  }
}
