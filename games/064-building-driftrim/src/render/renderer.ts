import type { GameState, Tile } from '../core/types';
import type { Events } from '../core/game';
import { TUNE } from '../core/game';
import {
  drawDebris,
  drawHookLine,
  drawLegend,
  drawPlayer,
  drawRaftFloor,
  drawRaftNet,
  drawRaftWall,
  drawShadow,
  drawShark,
  drawSharkFin,
  drawCracks,
  tileSea,
} from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, hereMarker } from './juice';

const S = 40;
const TOP = 66;
const BOTTOM = 74;
const KIND_JP = { wood: '木', cloth: '布', barrel: '樽' } as const;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private ip = new Interp(200, 2.5);
  private dip = new Interp(100, 3);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private sx = new SmoothValue(6, 99);
  private sy = new SmoothValue(6, 99);
  private swing = 0;
  private hurt = 0;
  private lastTick = -1;
  private seenStalk = -1;
  private milestone = 0;
  private bitePulse = 0;
  private burst = 0;
  private lastConsume = -1;
  constructor(private cv: HTMLCanvasElement) {
    cv.width = TUNE.w * S;
    cv.height = TOP + TUNE.h * S + BOTTOM;
    this.ctx = cv.getContext('2d') as CanvasRenderingContext2D;
  }
  reset(): void {
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.lastTick = -1;
    this.milestone = 0;
    this.seenStalk = -1;
  }
  /** 画面の座標 → マス */
  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: Math.floor(px / S), y: Math.floor((py - TOP) / S) };
  }
  private wx(x: number): number {
    return x * S + S / 2;
  }
  private wy(y: number): number {
    return TOP + y * S + S / 2;
  }

  /** 1 tick 進んだ後に出来事を拾う */
  consume(s: GameState, ev: Events): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    // 早送り（同じフレームに何 tick も進む）の間は、小さな数字を 1 つにまとめて重ならないようにする（v2 小#6）
    this.burst = now - this.lastConsume < 12 ? this.burst + 1 : 0;
    this.lastConsume = now;
    const quiet = this.burst >= 2;
    for (const sm of ev.smashed) {
      const x = this.wx(sm.x);
      const y = this.wy(sm.y);
      this.parts.emit(x, y, { count: quiet ? 4 : 12, colors: ['#e8f6ff', '#9ad8ff', '#c89a62'], speed: [60, 170], life: [0.3, 0.6], size: [2, 4], gravity: 320, shape: 'drop' });
      this.floats.addMerge(x, y - 12, `早瀬の${KIND_JP[sm.kind]}が砕けた（網なら拾えた）`, '#ff9a6a', 12, 1.0, 120);
    }
    for (const g of ev.got) {
      const x = this.wx(g.x);
      const y = this.wy(g.y);
      const n = g.kind === 'barrel' ? `+木${TUNE.barrelWood}・布${TUNE.barrelCloth}` : `+${KIND_JP[g.kind]}`;
      if (g.wasted) this.floats.addMerge(x, y - 10, '満杯で捨てた', '#ff9a8a', 12, 0.9, quiet ? 400 : 70);
      else this.floats.addMerge(x, y - 10, g.src === 'net' ? (g.fast ? `早瀬を網で ${n}` : `網 ${n}`) : n, g.kind === 'cloth' ? '#f4ecd8' : '#ffd38a', g.kind === 'barrel' ? 16 : 13, 0.9);
      this.parts.emit(x, y, { count: g.kind === 'barrel' ? 14 : 6, colors: ['#fff6c0', '#ffd34a', '#bfe8ff'], speed: [30, 110], life: [0.3, 0.6], size: [2, 3.5], gravity: 60, shape: 'spark' });
    }
    for (const b of ev.built) {
      const x = this.wx(b.x);
      const y = this.wy(b.y);
      this.flash.hit(`t${b.x},${b.y}`, now, 220);
      this.parts.emit(x, y, { count: 12, colors: ['#c89a62', '#8f5f31', '#e8d3a8'], speed: [40, 140], life: [0.3, 0.6], size: [2, 4], gravity: 300 });
      const label = b.kind === 'floor' ? '足場 +1' : b.kind === 'net' ? '網！ 自動で拾う' : '厚い縁！';
      if (quiet) this.floats.addMerge(x, y - 16, label, '#bff7a8', 13, 1.0, 400);
      else this.floats.add(x, y - 16, label, '#bff7a8', 13, 1.0);
      this.swing = 1;
      this.shake.add(0.06);
    }
    for (const r of ev.repaired) {
      this.flash.hit(`t${r.x},${r.y}`, now, 160);
      this.floats.addMerge(this.wx(r.x), this.wy(r.y) - 12, '直した', '#9ff0c8', 12, 0.8, quiet ? 400 : 30);
      this.swing = 1;
    }
    for (const b of ev.bites) {
      const x = this.wx(b.x);
      const y = this.wy(b.y);
      this.flash.hit(`t${b.x},${b.y}`, now, 140);
      if (quiet) this.floats.addMerge(x, y - 8, 'かじられた −1', '#ff6b6b', 13, 0.9, 400);
      else this.floats.add(x, y - 8, `かじられた −1（残り ${Math.max(0, b.hp)}）`, '#ff6b6b', 13, 0.9);
      this.parts.emit(x + s2(s.shark.sx), y + s2(s.shark.sy), { count: 14, colors: ['#e8f6ff', '#9ad8ff', '#ffffff'], speed: [60, 180], life: [0.3, 0.7], size: [2, 4], gravity: 380, shape: 'drop' });
      this.shake.add(0.18);
      this.bitePulse = 1;
    }
    for (const d of ev.destroyed) {
      const x = this.wx(d.x);
      const y = this.wy(d.y);
      this.parts.emit(x, y, { count: 26, colors: ['#b07a45', '#7a5230', '#e8f6ff'], speed: [80, 240], life: [0.4, 0.9], size: [3, 6], gravity: 420 });
      this.floats.add(x, y - 18, d.kind === 'net' ? '網を食べられた！' : '足場を食べられた！', '#ff4d4d', 16, 1.3);
      this.shake.add(0.4);
    }
    for (const st of ev.strikes) {
      const x = this.wx(st.x);
      const y = this.wy(st.y);
      this.swing = 1;
      this.flash.hit('shark', now, 140);
      this.parts.emit(x, y, { count: 10, colors: ['#ffffff', '#ffe28a'], speed: [80, 200], life: [0.15, 0.35], size: [2, 3], gravity: 0, shape: 'spark' });
      if (st.left >= 0) this.floats.add(x, y - 14, st.left > 0 ? `突いた！ あと ${st.left}` : '追い払った！', '#ffe28a', 15, 0.9);
      this.shake.add(0.12);
    }
    for (const r of ev.rot) {
      const x = this.wx(r.x);
      const y = this.wy(r.y);
      this.flash.hit(`t${r.x},${r.y}`, now, 200);
      this.parts.emit(x, y, { count: 10, colors: ['#9ad8ff', '#e8f6ff'], speed: [20, 70], life: [0.4, 0.8], size: [2, 3], gravity: 200, shape: 'drop' });
      this.floats.add(x, y - 10, r.hp > 0 ? `水が染みた −1（残り ${r.hp}）` : '水が染みて沈んだ！', '#7fc8ff', 12, 1.1);
    }
    if (ev.rot.length) this.banners.push(`静けさが終わった — 直さなかった ${ev.rot.length} マスに水が染みた`, '#7fc8ff', 'rot', now);
    if (ev.blood) this.banners.push('血の匂い！ 呼んだサメが傷んだ所へ逸れた（直してから呼ぶ）', '#ff7a7a', 'blood', now);
    if (ev.provoked && !ev.blood) this.banners.push(`サメを呼んだ！ 突く ${s.shark.patience} 回・食べる ${s.shark.appetite} マスまで・静けさ ${Math.round(s.shark.calmLen / 10)} 秒`, '#ffcf5a', 'provoke', now);
    if (ev.drivenOff) this.banners.push('追い払った！ 静けさ — 漂流物の群れが来る', '#8ff0ff', 'off', now);
    if (ev.fall) {
      this.hurt = 1;
      this.shake.add(0.6);
      this.floats.add(this.wx(s.player.x), this.wy(s.player.y) - 20, `落ちた！ −${TUNE.fallDmg}`, '#ff4d4d', 16, 1.2);
    }
    if (ev.phase === 'stalk' && this.seenStalk !== s.shark.n) {
      this.seenStalk = s.shark.n;
      this.banners.push('サメがうろつく — 縁に立って突けば、ここへ呼べる', '#ffb35a', 'stalk', now);
    }
    if (ev.phase === 'warn' && !s.shark.provoked && s.shark.eaten === 0) {
      const t = s.tiles.find((q) => q.x === s.shark.tx && q.y === s.shark.ty);
      this.banners.push(`サメが来る！ ${t?.kind === 'net' ? '網' : t && t.hp < t.maxHp ? '傷んだ所' : '縁'}を狙っている`, '#ff5a5a', 'warn', now);
    }
    if (ev.phase === 'calm' && !ev.drivenOff) this.banners.push('静けさ — 漂流物の群れ（広げるか、直すか）', '#8ff0ff', 'calm', now);
    if (ev.phase === 'flee' && s.shark.eaten >= s.shark.appetite) this.banners.push(`サメは満腹で去った（${s.shark.eaten} マス食べられた）`, '#ff8a8a', 'full', now);
    const ms = [10, 20, 30, 45, 60, 80];
    for (const m of ms) {
      if (s.tiles.length >= m && this.milestone < m) {
        this.milestone = m;
        if (m > 6) this.banners.push(`筏 ${m} マス！`, '#bff7a8', 'ms', now);
      }
    }
    if (s.over) this.banners.push(s.died ? `沈んだ… 点 ${s.metrics.score.toFixed(1)}` : `10 分 生き延びた！ 筏 ${s.tiles.length} マス・点 ${s.metrics.score.toFixed(1)}`, s.died ? '#ff6b6b' : '#ffe28a', 'end', now);
  }

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    const W = s.w * S;
    const H = s.h * S;
    const t = now / 1000;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    this.swing = Math.max(0, this.swing - dt * 4);
    this.hurt = Math.max(0, this.hurt - dt * 1.5);
    this.bitePulse = Math.max(0, this.bitePulse - dt * 3);
    ctx.save();
    ctx.fillStyle = '#0b1a28';
    ctx.fillRect(0, 0, this.cv.width, this.cv.height);
    const off = this.shake.offset(now, 9);
    ctx.translate(off.x, off.y);

    // 海と流れの帯
    for (let y = 0; y < s.h; y++)
      for (let x = 0; x < s.w; x++) {
        const rich = Math.exp(-((x - s.band) ** 2) / (2 * 2.2 * 2.2));
        tileSea(ctx, x * S, TOP + y * S, S, x, y, t + x * 0.13, rich);
      }
    // 風上の印
    ctx.fillStyle = 'rgba(200,235,255,0.75)';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    for (let x = 1; x < s.w; x += 4) ctx.fillText('↓ 流れ', x * S + S / 2, TOP + 12);
    ctx.fillStyle = 'rgba(255,240,170,0.9)';
    ctx.fillText('★ 漂流物の帯', s.band * S + S / 2, TOP + 26);
    this.drawRapids(s, now);

    // 置ける海（筏の隣の海は薄く、自分の隣で木が足りる所は強く光る）
    this.drawPlaceable(s, now);

    // 赤い線（狙われた縁）
    const sh = s.shark;
    if ((sh.phase === 'warn' || sh.phase === 'bite') && sh.tx >= 0) {
      const k = sh.phase === 'warn' ? 0.5 + 0.5 * Math.sin(now / 90) : 1;
      ctx.save();
      ctx.strokeStyle = `rgba(255,60,60,${0.6 + 0.4 * k})`;
      ctx.lineWidth = 5;
      ctx.setLineDash(sh.phase === 'warn' ? [8, 6] : []);
      const x0 = sh.tx * S;
      const y0 = TOP + sh.ty * S;
      ctx.beginPath();
      if (sh.sy === -1) (ctx.moveTo(x0, y0), ctx.lineTo(x0 + S, y0));
      if (sh.sy === 1) (ctx.moveTo(x0, y0 + S), ctx.lineTo(x0 + S, y0 + S));
      if (sh.sx === -1) (ctx.moveTo(x0, y0), ctx.lineTo(x0, y0 + S));
      if (sh.sx === 1) (ctx.moveTo(x0 + S, y0), ctx.lineTo(x0 + S, y0 + S));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255,60,60,0.5)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x0 + 2, y0 + 2, S - 4, S - 4);
      ctx.restore();
    }

    // 漂流物
    const live: number[] = [];
    for (const d of s.debris) {
      live.push(d.id);
      const p = this.dip.get(d.id, d.x, d.y, now);
      if (sh.phase === 'calm') {
        // 静けさの群れは明るく（報酬が来たと分かるように）
        const gx = this.wx(p.x);
        const gy = this.wy(p.y);
        const gr = ctx.createRadialGradient(gx, gy, 2, gx, gy, S * 0.7);
        gr.addColorStop(0, `rgba(170,255,250,${0.45 + 0.15 * Math.sin(now / 160 + d.id)})`);
        gr.addColorStop(1, 'rgba(170,255,250,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(gx - S, gy - S, S * 2, S * 2);
      }
      if (d.fast) {
        // 早瀬の物: 後ろに白い航跡（速くて手もフックも届かない）
        const gx = this.wx(p.x);
        const gy = this.wy(p.y);
        const tr = ctx.createLinearGradient(gx, gy - S * 1.4, gx, gy);
        tr.addColorStop(0, 'rgba(230,250,255,0)');
        tr.addColorStop(1, 'rgba(230,250,255,0.75)');
        ctx.fillStyle = tr;
        ctx.beginPath();
        ctx.moveTo(gx - S * 0.32, gy);
        ctx.lineTo(gx - S * 0.08, gy - S * 1.4);
        ctx.lineTo(gx + S * 0.08, gy - S * 1.4);
        ctx.lineTo(gx + S * 0.32, gy);
        ctx.fill();
      }
      drawDebris(ctx, this.wx(p.x), this.wy(p.y), S, d.kind, t + d.id, d.state === 'stuck' ? 0.6 + 0.4 * Math.sin(now / 150) : sh.phase === 'calm' ? 0.35 : 0);
      if (d.state === 'stuck') {
        ctx.fillStyle = 'rgba(255,240,150,0.95)';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${Math.ceil(d.stuckT / 10)}`, this.wx(p.x) + S * 0.36, this.wy(p.y) - S * 0.2);
      }
    }
    this.dip.keep(live);

    // 筏
    for (const tile of s.tiles) this.drawTile(tile, s, now, t);
    if (sh.phase === 'stalk' && TUNE.provoke) this.drawCallSpot(s, now);
    this.drawWallPreview(s);

    // サメ
    this.drawSharkLayer(s, now, t);

    // フックの縄
    const pl = s.player;
    const pp = this.ip.get('p', pl.x, pl.y, now);
    const px = this.wx(pp.x);
    const py = this.wy(pp.y);
    if (pl.hook >= 0) {
      const d = s.debris.find((q) => q.id === pl.hook);
      if (d) {
        const dp = this.dip.get(d.id, d.x, d.y, now);
        drawHookLine(ctx, px + pl.face * 8, py - 10, this.wx(dp.x), this.wy(dp.y), 6 + Math.sin(now / 120) * 3);
      }
    }
    // 自分
    if (pl.swim > 0) {
      ctx.strokeStyle = 'rgba(230,248,255,0.8)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(px, py + 6, 10 + i * 7 + (now / 60) % 7, 4 + i * 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawPlayer(ctx, px, py + 4, S * 0.7, { face: pl.face, tool: 'sword', flash: this.hurt, idle: now });
      ctx.fillStyle = 'rgba(29,95,143,0.75)';
      ctx.fillRect(px - S / 2, py + 8, S, S / 2);
    } else {
      drawShadow(ctx, px, py + S * 0.38, S * 0.55);
      drawPlayer(ctx, px, py + 2, S * 0.92, {
        face: pl.face,
        tool: 'sword',
        walk: pp.moving ? pp.walk : 0,
        swing: this.swing,
        flash: this.hurt,
        squash: pl.busy > 0 ? -0.08 * Math.sin(now / 60) : 0,
        idle: now,
        glow: pl.hook >= 0 ? 'rgba(255,230,150,0.25)' : null,
      });
      if (s.tiles.length > 12) hereMarker(ctx, px, py + S * 0.4, S * 0.9, now);
    }

    this.parts.draw(ctx, 0, 0);
    this.floats.draw(ctx, 0, 0);

    // 夕暮れ（最後の 2 分）: 足場の灯りと自分のまわりだけ明るい
    const dusk = clamp01((s.tick - (s.maxTick - 1200)) / 1200) * 0.5;
    if (dusk > 0) {
      const spots = [{ x: px, y: py, r: S * 4, flicker: 0.1 }];
      for (const tl of s.tiles) if (tl.kind !== 'floor') spots.push({ x: this.wx(tl.x), y: this.wy(tl.y), r: S * 1.6, flicker: 0.25 });
      this.light.draw(ctx, 0, TOP, W, H, dusk, '#1a1030', spots, now);
    }
    // 噛まれた時の画面の縁
    if (this.bitePulse > 0 || this.hurt > 0) {
      const k = Math.max(this.bitePulse * 0.5, this.hurt);
      const g = ctx.createRadialGradient(W / 2, TOP + H / 2, H * 0.3, W / 2, TOP + H / 2, W * 0.65);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(255,30,30,${0.45 * k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, TOP, W, H);
    }
    ctx.restore();

    this.drawHud(s, now);
    this.drawLegendBar(s);
    this.drawBanner(s, now);
  }

  /** 置ける海を薄く光らせる（タッチの「隣の海をタップ＝足場」の手がかり） */
  private drawPlaceable(s: GameState, now: number): void {
    const ctx = this.ctx;
    const p = s.player;
    const has = new Set(s.tiles.map((q) => q.y * s.w + q.x));
    const can = s.wood >= TUNE.costFloor;
    const seen = new Set<number>();
    const k = 0.5 + 0.5 * Math.sin(now / 260);
    for (const q of s.tiles) {
      for (const [dx, dy] of [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ]) {
        const x = q.x + dx;
        const y = q.y + dy;
        const id = y * s.w + x;
        if (has.has(id) || seen.has(id) || x < 1 || x > s.w - 2 || y < 2 || y > s.h - 2) continue;
        seen.add(id);
        const mine = Math.abs(x - p.x) + Math.abs(y - p.y) === 1 && p.swim <= 0;
        if (mine && can) {
          ctx.fillStyle = `rgba(190,255,170,${0.16 + 0.12 * k})`;
          ctx.fillRect(x * S + 3, TOP + y * S + 3, S - 6, S - 6);
          ctx.strokeStyle = `rgba(210,255,190,${0.6 + 0.3 * k})`;
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(x * S + 3, TOP + y * S + 3, S - 6, S - 6);
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(230,255,220,0.9)';
          ctx.font = 'bold 16px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('+', x * S + S / 2, TOP + y * S + S / 2 + 6);
        } else {
          ctx.strokeStyle = 'rgba(200,240,255,0.16)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x * S + 4, TOP + y * S + 4, S - 8, S - 8);
        }
      }
    }
  }

  /** うろつくサメ: 一番近い呼べる縁に「ここで突けば呼べる」の印 */
  private drawCallSpot(s: GameState, now: number): void {
    const ctx = this.ctx;
    const p = s.player;
    const has = (x: number, y: number) => s.tiles.some((q) => q.x === x && q.y === y);
    let best: Tile | null = null;
    let bd = 1e9;
    for (const q of s.tiles) {
      const water = [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ].some(([dx, dy]) => !has(q.x + dx, q.y + dy));
      if (!water) continue;
      const d = Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + (q.hp < q.maxHp ? 3 : 0);
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    if (!best) return;
    const x = this.wx(best.x);
    const y = this.wy(best.y);
    const k = (now / 700) % 1;
    ctx.save();
    ctx.strokeStyle = `rgba(255,170,70,${1 - k})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, S * (0.35 + 0.35 * k), 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    // 今呼んだ時のサメ（早く呼ぶほど弱いが静けさが短い）
    const prog = Math.max(0, Math.min(1, (s.shark.hunger - TUNE.stalkAt) / (100 - TUNE.stalkAt)));
    const calmS = Math.round((TUNE.calmT * (TUNE.calmMin + (1 - TUNE.calmMin) * prog)) / 10);
    const disc = TUNE.provokedBonus + Math.round(TUNE.earlyBonus * (1 - prog));
    const eat = Math.round(TUNE.earlyEat * (1 - prog));
    const sub = `今呼ぶと 突く −${disc}${eat ? `・食べる −${eat}` : ''}・静けさ ${calmS} 秒`;
    ctx.strokeText(sub, x, y - S * 0.62 - 14);
    ctx.fillStyle = '#ffe9b0';
    ctx.fillText(sub, x, y - S * 0.62 - 14);
    const txt = best.x === p.x && best.y === p.y ? 'ここで突けば呼べる（Space）' : 'ここで突けば呼べる';
    ctx.strokeText(txt, x, y - S * 0.62);
    ctx.fillStyle = '#ffcf7a';
    ctx.fillText(txt, x, y - S * 0.62);
    ctx.restore();
  }

  private drawTile(tile: Tile, s: GameState, now: number, t: number): void {
    const ctx = this.ctx;
    const x = tile.x * S;
    let y = TOP + tile.y * S;
    const fl = this.flash.level(`t${tile.x},${tile.y}`, now, 200);
    const age = s.tick - tile.born;
    ctx.save();
    if (age >= 0 && age < 6) {
      const k = easeOutBack(age / 6);
      ctx.translate(x + S / 2, y + S / 2);
      ctx.scale(0.6 + 0.4 * k, 0.6 + 0.4 * k);
      ctx.translate(-(x + S / 2), -(y + S / 2));
    }
    y += Math.sin(t * 1.6 + tile.x * 0.5 + tile.y * 0.3) * 1.2;
    if (tile.kind === 'floor') drawRaftFloor(ctx, x, y, S, tile.x, tile.y, fl);
    else if (tile.kind === 'net') {
      drawRaftNet(ctx, x, y, S, tile.x, tile.y, t, fl);
      if (tile.cd > 0) {
        // 張り直し中: 網がたるんで暗い＋残りの弧
        ctx.fillStyle = 'rgba(10,25,40,0.45)';
        ctx.fillRect(x + 2, y + 2, S - 4, S - 4);
        ctx.strokeStyle = '#ffe28a';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x + S / 2, y + S / 2, S * 0.28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (tile.cd / Math.max(1, TUNE.netCd)));
        ctx.stroke();
      }
    }
    else drawRaftWall(ctx, x, y, S, tile.x, tile.y, fl);
    if (tile.hp < tile.maxHp) {
      drawCracks(ctx, x, y, S, 1 - tile.hp / tile.maxHp, tile.x, tile.y);
      for (let i = 0; i < tile.maxHp; i++) {
        ctx.fillStyle = i < tile.hp ? '#7dff8a' : '#5a1d1d';
        ctx.fillRect(x + 4 + i * 5, y + S - 7, 4, 4);
      }
    }
    ctx.restore();
  }

  private drawSharkLayer(s: GameState, now: number, t: number): void {
    const ctx = this.ctx;
    const sh = s.shark;
    if (!s.tiles.length) return;
    let minX = 99,
      maxX = -1,
      minY = 99,
      maxY = -1;
    for (const q of s.tiles) {
      minX = Math.min(minX, q.x);
      maxX = Math.max(maxX, q.x);
      minY = Math.min(minY, q.y);
      maxY = Math.max(maxY, q.y);
    }
    const cx = this.wx((minX + maxX) / 2);
    const cy = this.wy((minY + maxY) / 2);
    const close = sh.phase === 'stalk' ? 1.2 : 2.4;
    const rx = ((maxX - minX) / 2 + close) * S;
    const ry = ((maxY - minY) / 2 + close) * S;
    const ox = cx + Math.cos(sh.ang) * rx;
    const oy = cy + Math.sin(sh.ang) * ry;
    let tx = ox;
    let ty = oy;
    if ((sh.phase === 'warn' || sh.phase === 'bite') && sh.tx >= 0) {
      const bx = this.wx(sh.tx + sh.sx * 0.95);
      const by = this.wy(sh.ty + sh.sy * 0.95);
      const k = sh.phase === 'bite' ? 1 : 1 - sh.t / (sh.provoked ? TUNE.provokeWarn : sh.eaten > 0 ? TUNE.retargetWarn : TUNE.warnT);
      tx = ox + (bx - ox) * clamp01(k);
      ty = oy + (by - oy) * clamp01(k);
    } else if (sh.phase === 'flee') {
      tx = cx + Math.cos(sh.ang) * rx * 2;
      ty = cy + Math.sin(sh.ang) * ry * 2;
    } else if (sh.phase === 'calm') {
      tx = cx + Math.cos(sh.ang) * s.w * S;
      ty = cy + Math.sin(sh.ang) * s.h * S;
    }
    const x = this.sx.update(tx, 1 / 60);
    const y = this.sy.update(ty, 1 / 60);
    if (sh.phase === 'calm' || x < -S || y < TOP - S || x > s.w * S + S || y > TOP + s.h * S + S) return;
    if (sh.phase === 'bite') {
      const ang = Math.atan2(-sh.sy, -sh.sx);
      const jaw = 0.5 + 0.5 * Math.sin((sh.biteT / TUNE.biteEvery) * Math.PI * 2 + now / 400);
      drawShark(ctx, x, y, S * 1.1, ang, jaw, this.flash.level('shark', now, 140));
      // 気の強さの残り
      ctx.fillStyle = '#ffe28a';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`突く あと ${sh.patience}`, x, y - S * 0.55);
    } else {
      const ang = sh.phase === 'warn' ? Math.atan2(ty - y || 0.01, tx - x || 0.01) : sh.ang + Math.PI / 2;
      drawSharkFin(ctx, x, y, S * 0.9, ang, sh.phase === 'stalk' || sh.phase === 'warn' ? 0.6 + 0.4 * Math.sin(now / 200) : clamp01((sh.hunger - 40) / 60) * 0.4, t);
      if (sh.phase === 'warn') {
        ctx.fillStyle = '#ff7070';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${(sh.t / 10).toFixed(1)} 秒`, x, y - S * 0.5);
      }
    }
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = s.w * S;
    ctx.fillStyle = '#10202e';
    ctx.fillRect(0, 0, W, TOP);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const left = Math.max(0, s.maxTick - s.tick);
    const mm = Math.floor(left / 600);
    const ss = String(Math.floor(left / 10) % 60).padStart(2, '0');
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`残り ${mm}:${ss}`, 10, 18);
    ctx.font = 'bold 16px sans-serif';
    const woodFull = s.wood >= s.woodCap;
    const clothFull = s.cloth >= s.clothCap;
    ctx.fillStyle = woodFull ? '#ff9a8a' : '#ffd38a';
    ctx.fillText(`木 ${s.wood}/${s.woodCap}`, 130, 18);
    ctx.fillStyle = clothFull ? '#ff9a8a' : '#f4ecd8';
    ctx.fillText(`布 ${s.cloth}/${s.clothCap}`, 230, 18);
    ctx.fillStyle = '#bff7a8';
    const m = s.metrics;
    ctx.fillText(`筏 ${s.tiles.length} マス（網 ${m.nets}・厚い縁 ${m.walls}）　当たる列 ${m.cols}`, 320, 18);
    ctx.fillStyle = '#ffe28a';
    ctx.textAlign = 'right';
    ctx.fillText(`点 ${m.score.toFixed(1)}`, W - 10, 18);
    ctx.textAlign = 'left';
    // サメの札
    const sh = s.shark;
    const over = Math.max(0, m.edge - TUNE.edgeKnee);
    const pat = Math.max(1, Math.round(TUNE.patBase + m.edge * TUNE.patEdge + over * TUNE.kneePat));
    ctx.font = '13px sans-serif';
    ctx.fillStyle = over > 0 ? (Math.floor(now / 400) % 2 ? '#ff8a6a' : '#ffd0a0') : '#cfe6f5';
    const eatUp = Math.floor(over * TUNE.kneeEat);
    const hungUp = over * TUNE.kneeHunger * 10;
    ctx.fillText(
      over > 0
        ? `縁 ${m.edge}＞膝 ${TUNE.edgeKnee}！★${pat} 空腹+${hungUp.toFixed(1)}/秒${eatUp > 0 ? ` 食べる+${eatUp}` : ''}`
        : `縁 ${m.edge}（膝 ${TUNE.edgeKnee} まで あと ${(TUNE.edgeKnee - m.edge).toFixed(1)}）★${pat}`,
      10,
      46,
    );
    const bx = 330;
    const bw = 220;
    ctx.fillStyle = '#233443';
    ctx.fillRect(bx, 38, bw, 16);
    const hk = sh.phase === 'calm' ? 0 : sh.hunger / 100;
    ctx.fillStyle = sh.phase === 'stalk' ? '#ff9a3a' : hk > 0.55 ? '#ffcf5a' : '#5ab8ff';
    ctx.fillRect(bx, 38, bw * hk, 16);
    ctx.fillStyle = '#ff5a5a';
    ctx.fillRect(bx + bw * (TUNE.stalkAt / 100) - 1, 35, 2, 22);
    ctx.strokeStyle = '#8aa';
    ctx.strokeRect(bx, 38, bw, 16);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`空腹 ${Math.floor(sh.hunger)}（+${(sh.rate * 10).toFixed(1)}/秒）`, bx + 6, 46);
    const ph: Record<string, string> = {
      circle: '遠くを回っている',
      stalk: 'うろつく！ 縁に立って突く（Space）で呼べる',
      warn: sh.provoked ? '呼んだサメが来る — 構えて' : '赤い線へ来る！ 駆けつけて突く',
      bite: `噛んでいる — 隣で突く（あと ${sh.patience}）`,
      flee: '去っていく',
      calm: `静けさ ${Math.ceil(sh.t / 10)} 秒 — 漂流物の群れ`,
    };
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = sh.phase === 'stalk' || sh.phase === 'warn' || sh.phase === 'bite' ? (Math.floor(now / 300) % 2 ? '#ff7a7a' : '#ffd0a0') : '#9ad8ff';
    ctx.fillText(`サメ: ${ph[sh.phase]}`, bx + bw + 12, 46);
  }

  /** 早瀬の列: 速い流れの筋が流れ落ち、一番上に網があれば「網で受けている」、無ければ「砕ける」 */
  private drawRapids(s: GameState, now: number): void {
    const rs = s.rapids ?? [];
    if (!rs.length) return;
    const ctx = this.ctx;
    ctx.save();
    for (const rx of rs) {
      const x0 = rx * S;
      ctx.fillStyle = 'rgba(160,220,255,0.13)';
      ctx.fillRect(x0 + 4, TOP, S - 8, s.h * S);
      ctx.strokeStyle = 'rgba(235,250,255,0.55)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 7; i++) {
        const yy = TOP + ((now / 4 + i * (s.h * S) / 7 + rx * 37) % (s.h * S));
        const xx = x0 + S * (0.3 + 0.4 * ((i * 0.37 + rx * 0.11) % 1));
        ctx.beginPath();
        ctx.moveTo(xx, yy);
        ctx.lineTo(xx, yy + S * 0.55);
        ctx.stroke();
      }
      let top: Tile | null = null;
      for (const q of s.tiles) if (q.x === rx && (!top || q.y < top.y)) top = q;
      const ok = top?.kind === 'net';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#000';
      const lab = ok ? '≫ 早瀬: 網で受けている ✓' : top ? '≫ 早瀬: 一番上を網に！' : '≫ 早瀬（網だけが拾う）';
      ctx.strokeText(lab, x0 + S / 2, TOP + s.h * S - 8);
      ctx.fillStyle = ok ? '#a8f7a0' : top ? (Math.floor(now / 400) % 2 ? '#ffb070' : '#ffe0a0') : '#cfefff';
      ctx.fillText(lab, x0 + S / 2, TOP + s.h * S - 8);
    }
    ctx.restore();
  }

  /** 足元・隣の足場を厚い縁にした時の縁の変化のプレビュー（布と木が足りる時だけ） */
  private drawWallPreview(s: GameState): void {
    const p = s.player;
    if (p.swim > 0 || s.wood < TUNE.costWall || s.cloth < TUNE.costWallCloth) return;
    const has = (x: number, y: number) => s.tiles.some((q) => q.x === x && q.y === y);
    const here = s.tiles.find((q) => q.x === p.x && q.y === p.y);
    if (!here || here.kind !== 'floor') return;
    const sides = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ].filter(([dx, dy]) => !has(p.x + dx, p.y + dy)).length;
    if (!sides) return;
    const cut = sides * (1 - TUNE.wallSide);
    const after = s.metrics.edge - cut;
    const left = TUNE.edgeKnee - after;
    const ctx = this.ctx;
    const x = this.wx(p.x);
    const y = this.wy(p.y) + S * 0.78;
    const txt = `V で厚い縁: 縁 −${cut.toFixed(1)} → ${left >= 0 ? `膝まで あと ${left.toFixed(1)}` : `膝を ${(-left).toFixed(1)} 超え`}`;
    ctx.save();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(txt, x, y);
    ctx.fillStyle = '#d8c8ff';
    ctx.fillText(txt, x, y);
    ctx.restore();
  }

  private drawLegendBar(s: GameState): void {
    const ctx = this.ctx;
    const W = s.w * S;
    const y0 = TOP + s.h * S;
    ctx.fillStyle = '#10202e';
    ctx.fillRect(0, y0, W, BOTTOM);
    const L = 24;
    drawLegend(
      ctx,
      8,
      y0 + 11,
      L,
      [
        { label: '自分', draw: (c, x, y, k) => drawPlayer(c, x + k / 2, y + k / 2, k, { tool: 'sword' }) },
        { label: '足場（木 3）', draw: (c, x, y, k) => drawRaftFloor(c, x, y, k, 0, 0) },
        { label: '網（布 2＋木 1、自動で拾う・4 秒張り直し）', draw: (c, x, y, k) => drawRaftNet(c, x, y, k, 0, 0) },
        { label: '厚い縁（木 2＋布 2）', draw: (c, x, y, k) => drawRaftWall(c, x, y, k, 0, 0) },
        { label: '木', draw: (c, x, y, k) => drawDebris(c, x + k / 2, y + k / 2, k, 'wood') },
        { label: '布', draw: (c, x, y, k) => drawDebris(c, x + k / 2, y + k / 2, k, 'cloth') },
        { label: '樽（木3＋布2、重い）', draw: (c, x, y, k) => drawDebris(c, x + k / 2, y + k / 2, k, 'barrel') },
        { label: '早瀬（網だけが拾う）', draw: (c, x, y, k) => ((c.fillStyle = 'rgba(160,220,255,0.35)'), c.fillRect(x + k * 0.2, y, k * 0.6, k), (c.strokeStyle = '#fff'), (c.lineWidth = 2), c.beginPath(), c.moveTo(x + k / 2, y + 3), c.lineTo(x + k / 2, y + k - 3), c.stroke()) },
        { label: 'サメ', draw: (c, x, y, k) => drawSharkFin(c, x + k / 2, y + k * 0.7, k, 0, 0) },
      ],
      W - 16,
    );
  }

  private drawBanner(s: GameState, now: number): void {
    const b = this.banners.get(now, 2200, 6000);
    if (!b) return;
    const ctx = this.ctx;
    const W = s.w * S;
    const k = b.k;
    const a = k < 0.15 ? k / 0.15 : k > 0.8 ? (1 - k) / 0.2 : 1;
    const sc = k < 0.15 ? easeOutBack(k / 0.15) : 1;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    const y = TOP + 70;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, y - 24, W, 48);
    ctx.translate(W / 2, y);
    ctx.scale(sc, sc);
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000';
    const txt = b.b.n > 1 ? `${b.b.text} ×${b.b.n}` : b.b.text;
    ctx.strokeText(txt, 0, 0);
    ctx.fillStyle = b.b.color;
    ctx.fillText(txt, 0, 0);
    ctx.restore();
  }
}

function s2(v: number): number {
  return v * S * 0.6;
}
