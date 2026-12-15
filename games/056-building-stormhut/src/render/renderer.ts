/**
 * 056-building-stormhut の描画。core の state を読むだけ（core は触らない）。
 * 描画は requestAnimationFrame（main.ts の startLoop）、ロジックは 10tps。出来事（state.events）を拾って粒子・数字・揺れ・帯にする。
 */
import { T, DX, DY, DIR_NAME, type GameState } from '../core/types';
import { UPGRADES, TUNE, strOf } from '../core/game';
import {
  drawPlayer,
  drawShadow,
  tileGrass,
  drawPad,
  drawDropship,
  drawLegend,
  drawTree,
  drawSmallRock,
  drawBoulder,
  drawCrystal,
  drawHutWall,
  drawRoof,
  drawWindArrow,
  drawGuideArrow,
  drawMatIcon,
  type LegendItem,
} from './sprites';
import { Interp, Particles, Floaters, Shake, Flash, Light, BannerQueue, hereMarker, clamp01, easeOutBack, fxRand } from './juice';

export const TS = 32;
const HUD = 58;
const FOOT = 34;

const fmt = (ticks: number) => {
  const sec = Math.max(0, Math.floor(ticks / 10));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(200, 0);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private swingT = 0;
  private hurtT = 0;
  private lastTick = -1;
  private sealedT = 0;
  private podT = -1;
  /** v3: 風見の前触れの時刻（回る先の面を大きく脈打たせる） */
  private veerWarnT = -1e9;
  /** 野営のカードの当たり（main.ts のクリック用） */
  cards: { x: number; y: number; w: number; h: number; index: number }[] = [];
  skipRect: { x: number; y: number; w: number; h: number } | null = null;
  /** 観戦の早送り倍率（帯の古さを測る） */
  speed = 1;

  constructor(public canvas: HTMLCanvasElement) {
    canvas.width = TUNE.W * TS;
    canvas.height = HUD + TUNE.H * TS + FOOT;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.banners.clear();
    this.lastTick = -1;
    this.podT = -1;
  }

  // ─────────────── 出来事を拾う ───────────────

  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    const cx = (x: number) => x * TS + TS / 2;
    const cy = (y: number) => HUD + y * TS + TS / 2;
    for (const e of s.events) {
      const X = cx(e.x);
      const Y = cy(e.y);
      switch (e.kind) {
        case 'work':
          this.swingT = now;
          if (e.v === T.TREE) this.flash.hit(`t${e.x},${e.y}`, now, 180);
          if (s.tick % 3 === 0)
            this.parts.emit(X, Y, {
              count: 3,
              colors: e.v === T.TREE ? ['#c89a5a', '#6a4a2a', '#3f7a2f'] : e.v === T.ROCK ? ['#9a9ca0', '#d0d0d0'] : ['#d08aff', '#ffffff'],
              speed: [40, 110],
              life: [0.2, 0.45],
              size: [2, 4],
              gravity: 260,
              shape: e.v === T.CRYSTAL ? 'spark' : 'square',
            });
          break;
        case 'chop':
          this.parts.emit(X, Y, { count: 16, colors: ['#3f7a2f', '#5a9a3a', '#c89a5a'], speed: [60, 180], life: [0.4, 0.9], size: [2, 5], gravity: 200 });
          this.floats.add(X, Y - 10, `+木${e.v}`, '#e0c08a', 14);
          break;
        case 'mine':
          this.parts.emit(X, Y, { count: 14, colors: ['#9a9ca0', '#c0c2c4', '#606264'], speed: [60, 200], life: [0.3, 0.8], size: [2, 5], gravity: 300 });
          this.floats.add(X, Y - 10, `+石${e.v}`, '#d0d4da', 14);
          this.shake.add(2);
          break;
        case 'crystal':
          this.parts.emit(X, Y, { count: 26, colors: ['#d08aff', '#ffffff', '#9b59d0'], speed: [60, 220], life: [0.5, 1.1], size: [2, 4], gravity: -40, shape: 'spark' });
          this.floats.add(X, Y - 12, `+結晶${e.v}`, '#e6b0ff', 17, 1.2);
          break;
        case 'build':
          this.parts.emit(X, Y + TS / 3, { count: 12, colors: e.v === 2 ? ['#a0a2a8', '#6a6c70'] : ['#c89a5a', '#8a5a2a'], speed: [30, 120], life: [0.3, 0.6], size: [2, 4], gravity: 200, shape: 'smoke' });
          this.flash.hit(`w${e.x},${e.y}`, now, 160);
          this.shake.add(1.5);
          break;
        case 'repair':
          this.floats.add(X, Y - 8, `+${e.v}`, '#8fe88f', 13);
          this.flash.hit(`w${e.x},${e.y}`, now, 160);
          break;
        case 'dismantle':
          this.parts.emit(X, Y, { count: 10, colors: ['#c89a5a', '#a0a2a8'], speed: [40, 120], life: [0.3, 0.6], size: [2, 4], gravity: 250 });
          break;
        case 'gust':
          if (e.v) {
            this.flash.hit(`w${e.x},${e.y}`, now, 200);
            this.floats.addSum(X, Y - 6, `g${e.x},${e.y}`, e.v, '#ffb090', 13);
            this.parts.emit(X, Y, { count: 8, colors: ['#6a4a2a', '#3f7a2f', '#a0a2a8'], speed: [80, 220], life: [0.3, 0.7], size: [2, 4], gravity: 100 });
            this.shake.add(2.5);
          }
          break;
        case 'break':
          this.parts.emit(X, Y, { count: 30, colors: ['#8a5a2a', '#a0a2a8', '#5b3b1c', '#d0d0d0'], speed: [80, 260], life: [0.5, 1.1], size: [3, 6], gravity: 250 });
          this.floats.add(X, Y - 10, '崩れた！', '#ff7a5a', 16, 1.1);
          this.shake.add(7);
          break;
        case 'hurt':
          this.hurtT = now;
          this.floats.addSum(X, Y - 16, 'hurt', e.v ?? 0, '#ff6a6a', 13);
          break;
        case 'forecast':
          this.banners.push(`嵐の予告: ${DIR_NAME[e.v ?? 0]}から　${fmt(s.storm.startMin)}〜${fmt(s.storm.startMax)}${veerTxt(s.storm)}${s.pod.cands.length ? '　迎えは端の「?」のどこか' : ''}`, '#ffd84a', 'forecast', now, at);
          break;
        case 'warn':
          this.banners.push(`空が暗くなった — 嵐まであと ${fmt(s.storm.start - s.et)}`, '#ffb04a', 'warn', now, at);
          break;
        case 'storm':
          this.banners.push(`嵐が来た！ ${s.storm.omni ? '全方位' : `${DIR_NAME[e.v ?? 0]}から`}（強さ ${s.storm.str.toFixed(1)}）`, '#ff6a4a', 'storm', now, at);
          this.shake.add(8);
          break;
        case 'veerwarn':
          this.veerWarnT = now;
          this.banners.push(`風見が回り始めた — あと ${Math.round(TUNE.veerWarn / 10)} 秒で${DIR_NAME[e.v ?? 0]}から！ ${DIR_NAME[e.v ?? 0]}の壁を直せ（R）`, '#ffb04a', 'veerwarn', now, at);
          this.shake.add(3);
          break;
        case 'veer':
          this.banners.push(`風が回った → ${DIR_NAME[e.v ?? 0]}から`, '#ff8a4a', 'veer', now, at);
          this.shake.add(5);
          break;
        case 'sealed':
          this.sealedT = now;
          this.banners.push(`閉じた！ 部屋 ${e.v} マス`, '#8fe88f', 'sealed', now, at);
          this.parts.emit(X, Y, { count: 18, colors: ['#ffe9a0', '#c9a25a'], speed: [30, 90], life: [0.5, 1], size: [2, 4], gravity: -30, shape: 'spark' });
          break;
        case 'breach':
          this.banners.push('部屋が割れた！ 直せ！', '#ff5a4a', 'breach', now, at);
          this.shake.add(6);
          break;
        case 'calm':
          this.banners.push(`嵐が止んだ — 迎えの船は${podSide(s)}へ！`, '#9ad8ff', 'calm', now, at);
          this.podT = now;
          break;
        case 'board':
          this.banners.push(`帰還！ 結晶 ${e.v} を持ち帰った`, '#8fe88f', 'end', now, at);
          this.parts.emit(X, Y, { count: 40, colors: ['#d08aff', '#ffe9a0', '#ffffff'], speed: [80, 260], life: [0.6, 1.3], size: [2, 5], gravity: -60, shape: 'spark' });
          break;
        case 'die':
          this.banners.push('嵐に呑まれた… 結晶は失った', '#ff5a4a', 'end', now, at);
          this.shake.add(10);
          break;
        case 'strand':
          this.banners.push('船に乗り遅れた… 取り残された', '#ff5a4a', 'end', now, at);
          break;
        case 'expstart':
          this.floats.clear();
          this.parts.clear();
          this.banners.push(`降下 ${e.v}/${TUNE.exps}`, '#ffffff', 'exp', now, at);
          this.podT = -1;
          break;
        case 'upgrade':
          this.banners.push(`強化: ${e.text}`, '#e6b0ff', 'up', now, at);
          break;
      }
    }
  }

  // ─────────────── 描く ───────────────

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    ctx.save();
    ctx.fillStyle = '#16181c';
    ctx.fillRect(0, 0, W, H);
    const sh = this.shake.offset(now, 9);
    ctx.translate(sh.x, sh.y);
    this.drawWorld(s, now);
    ctx.restore();
    this.drawHud(s, now);
    this.drawBanner(s, now);
    this.drawLegendBar();
    if (s.phase === 'camp' || s.phase === 'over') this.drawCamp(s);
  }

  private drawWorld(s: GameState, now: number): void {
    const ctx = this.ctx;
    const st = s.storm;
    const wind = st.active ? (st.cur as number) : -1;
    // 風下へ向く揺れ
    const swayBase = st.active ? 0.8 : s.storm.start >= 0 && s.et >= s.storm.start - TUNE.warn ? 0.3 : 0.08;
    const swayDir = wind >= 0 ? wind : 1;
    const swayX = -DX[swayDir];
    const outside = this.outsideAir(s);
    for (let y = 0; y < s.H; y++) {
      for (let x = 0; x < s.W; x++) {
        const px = x * TS;
        const py = HUD + y * TS;
        tileGrass(ctx, px, py, TS, x, y);
      }
    }
    // 屋根の下（閉じた所）
    for (let i = 0; i < s.kind.length; i++) {
      const k = s.kind[i];
      if (k === T.WALL || k === T.BOULDER || outside[i]) continue;
      const x = i % s.W;
      const y = (i - x) / s.W;
      ctx.fillStyle = '#6a5236';
      ctx.fillRect(x * TS, HUD + y * TS, TS, TS);
    }
    for (let y = 0; y < s.H; y++) {
      for (let x = 0; x < s.W; x++) {
        const i = y * s.W + x;
        const k = s.kind[i];
        const px = x * TS;
        const py = HUD + y * TS;
        const work = s.player.workAt === i ? clamp01(s.player.work / Math.max(1, s.hp[i])) : 0;
        if (k === T.PAD) {
          const isPod = x === s.pod.x && y === s.pod.y;
          // v3: 端の迎えの候補は1マスに収まる小さい発着場（真ん中の降りた所は大きいまま）
          const cand = s.pod.cands.some((c) => c.x === x && c.y === y);
          const landedHere = s.pod.landed && isPod;
          if (cand && s.pod.landed && !isPod) ctx.globalAlpha = 0.35;
          drawPad(ctx, px + TS / 2, py + TS / 2, cand ? TS * (landedHere ? 0.62 : 0.5) : TS, landedHere, now);
          ctx.globalAlpha = 1;
          // 予告から嵐が止むまで「?」が脈打つ（どれに降りるかは嵐が止むまで分からない）
          if (cand && s.storm.known && !s.pod.landed) {
            const k = 0.6 + 0.4 * Math.sin(now / 260 + x);
            ctx.save();
            ctx.font = 'bold 22px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineWidth = 4;
            ctx.strokeStyle = 'rgba(10,20,40,0.9)';
            const qx = Math.min(s.W * TS - 12, Math.max(12, px + TS / 2));
            const qy = Math.min(HUD + s.H * TS - 12, Math.max(HUD + 14, py + TS / 2)) - 4 * k;
            ctx.strokeText('?', qx, qy);
            ctx.shadowColor = '#9ad8ff';
            ctx.shadowBlur = 10 * k;
            ctx.fillStyle = `rgba(154,216,255,${0.7 + 0.3 * k})`;
            ctx.fillText('?', qx, qy);
            ctx.restore();
          }
        }
        else if (k === T.ROCK) drawSmallRock(ctx, px, py, TS, x, y, work);
        else if (k === T.CRYSTAL) drawCrystal(ctx, px, py, TS, now, work);
        else if (k === T.BOULDER) {
          const b = (dx: number, dy: number) => {
            const nx = x + dx;
            const ny = y + dy;
            return nx >= 0 && ny >= 0 && nx < s.W && ny < s.H && s.kind[ny * s.W + nx] === T.BOULDER;
          };
          drawBoulder(ctx, px, py, TS, x, y, [b(0, -1), b(1, 0), b(0, 1), b(-1, 0)]);
        } else if (k === T.WALL) {
          const max = s.mat[i] === 2 ? TUNE.stoneHp * (s.upgrades.includes('frame') ? 1.6 : 1) : TUNE.woodHp;
          let face = -1;
          if (wind >= 0) {
            const nx = x + DX[wind];
            const ny = y + DY[wind];
            const j = ny * s.W + nx;
            const open = nx < 0 || ny < 0 || nx >= s.W || ny >= s.H || (s.kind[j] !== T.WALL && s.kind[j] !== T.BOULDER && outside[j]);
            if (open) face = wind;
          }
          const fl = this.flash.level(`w${x},${y}`, now, 200);
          drawHutWall(ctx, px, py, TS, s.mat[i], s.hp[i] / max, x, y, fl, face, face >= 0 ? (now % 1000) / 1000 : 0);
        }
      }
    }
    // 木は上に重ねて描く（葉が隣にかかる）
    for (let y = 0; y < s.H; y++) {
      for (let x = 0; x < s.W; x++) {
        const i = y * s.W + x;
        if (s.kind[i] !== T.TREE) continue;
        const sway = swayX * swayBase * (0.7 + 0.3 * Math.sin(now / 240 + x * 0.7 + y * 0.3));
        const hit = this.flash.level(`t${x},${y}`, now, 180);
        const work = s.player.workAt === i ? clamp01(s.player.work / Math.max(1, s.hp[i])) : 0;
        drawTree(ctx, x * TS, HUD + y * TS, TS, x, y, sway, hit, work);
      }
    }
    // 屋根（閉じた部屋）
    const p = s.player;
    if (p.room > 0) {
      const k = clamp01((now - this.sealedT) / 400);
      for (let i = 0; i < s.kind.length; i++) {
        if (outside[i] || s.kind[i] === T.WALL || s.kind[i] === T.BOULDER) continue;
        const x = i % s.W;
        const y = (i - x) / s.W;
        if (x === p.x && y === p.y) continue;
        drawRoof(ctx, x * TS, HUD + y * TS, TS, k);
      }
    }
    // 迎えの船
    if (s.pod.landed || this.podT > 0) {
      const k = this.podT > 0 ? clamp01((now - this.podT) / 1500) : 1;
      drawDropship(ctx, s.pod.x * TS + TS / 2, HUD + s.pod.y * TS + TS / 2 - (1 - k) * 160, TS, 1 - k, now);
    }
    // 自分
    const ip = this.interp.get('p', p.x * TS + TS / 2, HUD + p.y * TS + TS / 2, now);
    const foot = ip.y + TS * 0.42;
    drawShadow(ctx, ip.x, foot, TS * 0.6, 0.35);
    const swing = clamp01(1 - (now - this.swingT) / 220);
    const hurt = clamp01(1 - (now - this.hurtT) / 200);
    drawPlayer(ctx, ip.x, ip.y + TS * 0.05, TS * 0.95, {
      face: p.face === 3 ? -1 : 1,
      body: '#3a7bd5',
      tool: 'pick',
      walk: ip.moving ? ip.walk : 0,
      swing,
      flash: hurt,
      idle: now,
      lamp: st.active || (st.start >= 0 && s.et >= st.start - TUNE.warn),
    });
    if (st.active || p.exposed === false) hereMarker(ctx, ip.x, foot, TS, now);
    // v3: 迎えの船が降りたら、自分の頭の上に船への矢印（遠いほど大きく脈打つ）
    if (s.pod.landed && s.phase === 'expedition') {
      const tx = s.pod.x * TS + TS / 2;
      const ty = HUD + s.pod.y * TS + TS / 2;
      const dist = Math.abs(s.pod.x - p.x) + Math.abs(s.pod.y - p.y);
      if (dist > 1) drawGuideArrow(ctx, ip.x, ip.y - TS * 0.95, Math.atan2(ty - ip.y, tx - ip.x), TS * 0.7, now, '#9ad8ff', dist);
    }
    // 向いているマス（作業・建てる先）
    if (s.phase === 'expedition') {
      const fx = p.x + DX[p.face];
      const fy = p.y + DY[p.face];
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(fx * TS + 2, HUD + fy * TS + 2, TS - 4, TS - 4);
      ctx.setLineDash([]);
    }
    // 嵐の風の筋（風上の縁から流れる）
    if (st.active && wind >= 0) {
      const ang = Math.atan2(-DY[wind], -DX[wind]);
      for (let k = 0; k < 6; k++) {
        const sx = wind === 1 ? s.W * TS : wind === 3 ? 0 : fxRand() * s.W * TS;
        const sy = wind === 0 ? HUD : wind === 2 ? HUD + s.H * TS : HUD + fxRand() * s.H * TS;
        this.parts.emit(sx, sy, { count: 1, colors: ['rgba(200,220,255,0.75)', 'rgba(160,190,230,0.6)', 'rgba(90,140,60,0.8)'], speed: [420, 600], angle: ang, spread: 0.12, life: [1.2, 2], size: [1.5, 3], shape: 'drop', jitter: 6 });
      }
    } else if (st.active && st.omni) {
      for (let k = 0; k < 4; k++) this.parts.emit(fxRand() * s.W * TS, HUD + fxRand() * s.H * TS, { count: 1, colors: ['rgba(200,220,255,0.6)'], speed: [200, 400], life: [0.4, 0.8], size: [1.5, 2.5], shape: 'drop' });
    }
    this.parts.draw(ctx, 0, 0);
    // 予告の矢印（風の来る縁）
    if (st.known && !s.pod.landed) {
      const blink = 0.5 + 0.5 * Math.sin(now / 200);
      const d1 = st.dir1 as number;
      const unknown2 = st.veer && (st.dir2 as number) < 0 && d1 >= 0;
      const cand = unknown2 ? [(d1 + 1) % 4, (d1 + 3) % 4] : [];
      const dirs = st.omni ? [0, 1, 2, 3] : st.active ? [wind, ...(st.veer && (st.dir2 as number) >= 0 && st.dir2 !== wind ? [st.dir2 as number] : []), ...cand] : st.veer ? [d1, ...(unknown2 ? cand : [st.dir2 as number])] : [d1];
      for (const d of dirs) {
        if (d < 0) continue;
        const second = (st.veer && d === st.dir2 && d !== wind) || cand.includes(d);
        for (let k = 1; k < 5; k++) {
          const along = k / 5;
          const ax = d === 1 ? s.W * TS - 18 : d === 3 ? 18 : along * s.W * TS;
          const ay = d === 0 ? HUD + 18 : d === 2 ? HUD + s.H * TS - 18 : HUD + along * s.H * TS;
          ctx.globalAlpha = cand.includes(d) ? 0.3 : second ? 0.5 : 1;
          drawWindArrow(ctx, ax, ay, 26, d, blink, st.active && !second);
          ctx.globalAlpha = 1;
          if (cand.includes(d) && k === 2) {
            ctx.font = 'bold 16px sans-serif';
            ctx.fillStyle = 'rgba(255,216,74,0.9)';
            ctx.textAlign = 'center';
            ctx.fillText('?', ax, ay + 22 * (d === 0 ? 1 : d === 2 ? -1 : 0) + (d === 1 || d === 3 ? -18 : 0));
            ctx.textAlign = 'left';
          }
        }
      }
    }
    // 暗さ（前触れから嵐の間）と明かり
    let dark = 0;
    if (st.active) dark = 0.55;
    else if (st.start >= 0 && s.et >= st.start - TUNE.warn && !s.pod.landed) dark = 0.55 * clamp01((s.et - (st.start - TUNE.warn)) / TUNE.warn);
    if (dark > 0) {
      const spots = [{ x: ip.x, y: ip.y, r: TS * 3.2, power: 0.95, flicker: 0.08 }];
      if (s.pod.landed) spots.push({ x: s.pod.x * TS + TS / 2, y: HUD + s.pod.y * TS + TS / 2, r: TS * 4, power: 0.9, flicker: 0 });
      this.light.draw(ctx, 0, HUD, s.W * TS, s.H * TS, dark, '#0a0e1c', spots.map((q) => ({ ...q, y: q.y - HUD })), now);
    }
    // 予告の後〜嵐の間: これから風を受ける面を点線の赤で予告（回る先が分からない間は左右の候補を薄く）
    if (st.known && !s.pod.landed && !st.omni && (st.dir1 as number) >= 0) {
      const d1 = st.dir1 as number;
      const faces: { d: number; a: number }[] = [];
      if (!st.active) faces.push({ d: d1, a: 0.9 });
      if (st.veer) {
        if ((st.dir2 as number) >= 0) {
          if (st.dir2 !== wind) faces.push({ d: st.dir2 as number, a: st.active ? 1 : 0.7 });
        } else for (const d of [(d1 + 1) % 4, (d1 + 3) % 4]) faces.push({ d, a: s.player.room > 0 ? 0.55 : 0.35 });
      }
      const pulse = 0.6 + 0.4 * Math.sin(now / 160);
      // v3: 風見の前触れから2秒は、回る先の面を太く黄色く脈打たせる
      const vw = clamp01(1 - (now - this.veerWarnT) / 2000);
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -(now / 40) % 9;
      for (let i = 0; i < s.kind.length; i++) {
        if (s.kind[i] !== T.WALL) continue;
        const x = i % s.W;
        const y = (i - x) / s.W;
        for (const f of faces) {
          const nx = x + DX[f.d];
          const ny = y + DY[f.d];
          const open = nx < 0 || ny < 0 || nx >= s.W || ny >= s.H || (s.kind[ny * s.W + nx] !== T.WALL && s.kind[ny * s.W + nx] !== T.BOULDER && outside[ny * s.W + nx]);
          if (!open) continue;
          const px = x * TS;
          const py = HUD + y * TS;
          const path = () => {
            ctx.beginPath();
            if (f.d === 0) (ctx.moveTo(px + 2, py + 2), ctx.lineTo(px + TS - 2, py + 2));
            else if (f.d === 2) (ctx.moveTo(px + 2, py + TS - 2), ctx.lineTo(px + TS - 2, py + TS - 2));
            else if (f.d === 1) (ctx.moveTo(px + TS - 2, py + 2), ctx.lineTo(px + TS - 2, py + TS - 2));
            else (ctx.moveTo(px + 2, py + 2), ctx.lineTo(px + 2, py + TS - 2));
          };
          const hot = vw > 0 && f.d === st.dir2 ? vw : 0;
          // 暗い下地で縁取り → 光る赤（暗い嵐の中でも見える）
          ctx.shadowBlur = 0;
          ctx.strokeStyle = `rgba(0,0,0,${0.55 * f.a})`;
          ctx.lineWidth = 8 + hot * 4;
          path();
          ctx.stroke();
          ctx.shadowColor = hot ? '#ffd84a' : '#ff3a2a';
          ctx.shadowBlur = 10 + hot * 10;
          ctx.strokeStyle = hot ? `rgba(255,${Math.round(120 + 100 * hot)},60,${Math.min(1, f.a * pulse + hot)})` : `rgba(255,80,55,${f.a * pulse})`;
          ctx.lineWidth = 5 + hot * 4 * (0.6 + 0.4 * Math.sin(now / 70));
          path();
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    // 嵐の中: 隣の壁が傷んでいたら「直す」の光（R で直す）
    if (st.active) {
      const pp = s.player;
      const frame = s.upgrades.includes('frame') ? 1.6 : 1;
      for (let d = 0; d < 4; d++) {
        const x = pp.x + DX[d];
        const y = pp.y + DY[d];
        if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
        const j = y * s.W + x;
        if (s.kind[j] !== T.WALL) continue;
        const max = s.mat[j] === 2 ? TUNE.stoneHp * frame : TUNE.woodHp;
        const r = s.hp[j] / max;
        const have = s.mat[j] === 2 ? pp.stone : pp.wood;
        if (r > 0.6) continue;
        const g = 0.35 + 0.35 * Math.sin(now / 110 + d);
        ctx.save();
        ctx.shadowColor = '#7dff8a';
        ctx.shadowBlur = 14;
        ctx.shadowColor = have > 0 ? '#7dff8a' : '#ff6a4a';
        ctx.strokeStyle = have > 0 ? `rgba(125,255,138,${g + 0.2})` : `rgba(255,106,74,${g + 0.2})`;
        ctx.lineWidth = 3;
        ctx.strokeRect(x * TS + 3, HUD + y * TS + 3, TS - 6, TS - 6);
        ctx.restore();
        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = have > 0 ? '#d8ffd8' : '#ffd0c8';
        ctx.textAlign = 'center';
        ctx.fillText(have > 0 ? 'R' : s.mat[j] === 2 ? '石0' : '木0', x * TS + TS / 2, HUD + y * TS + TS / 2 + 4);
        ctx.textAlign = 'left';
      }
    }
    // 晒されている時の赤い縁
    if (st.active && p.exposed) {
      const g = ctx.createRadialGradient(s.W * TS / 2, HUD + s.H * TS / 2, s.H * TS * 0.35, s.W * TS / 2, HUD + s.H * TS / 2, s.W * TS * 0.62);
      g.addColorStop(0, 'rgba(255,40,40,0)');
      g.addColorStop(1, `rgba(255,40,40,${0.25 + 0.15 * Math.sin(now / 120)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, HUD, s.W * TS, s.H * TS);
    }
    this.floats.draw(ctx, 0, 0);
  }

  private outsideAir(s: GameState): Uint8Array {
    const W = s.W;
    const Hh = s.H;
    const o = new Uint8Array(W * Hh);
    const solid = (k: number) => k === T.WALL || k === T.BOULDER;
    const q: number[] = [];
    const seed = (i: number) => {
      if (!o[i] && !solid(s.kind[i])) {
        o[i] = 1;
        q.push(i);
      }
    };
    for (let x = 0; x < W; x++) (seed(x), seed((Hh - 1) * W + x));
    for (let y = 0; y < Hh; y++) (seed(y * W), seed(y * W + W - 1));
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const x = i % W;
      const y = (i - x) / W;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= Hh) continue;
        seed(ny * W + nx);
      }
    }
    return o;
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    ctx.fillStyle = '#20232a';
    ctx.fillRect(0, 0, W, HUD);
    ctx.fillStyle = '#3a3f48';
    ctx.fillRect(0, HUD - 2, W, 2);
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`降下 ${Math.min(s.exp + 1, TUNE.exps)}/${TUNE.exps}`, 12, 18);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#c8ccd4';
    ctx.fillText(`${fmt(s.et)}`, 12, 42);
    // 嵐の知らせ
    const st = s.storm;
    let msg = '';
    let col = '#c8ccd4';
    if (s.phase !== 'expedition') msg = '';
    else if (s.pod.landed) {
      msg = `迎えの船が${podSide(s)}で待っている（${Math.abs(s.pod.x - s.player.x) + Math.abs(s.pod.y - s.player.y)}マス）— 飛び立つまで ${fmt(s.pod.departAt - s.et)}`;
      col = '#9ad8ff';
    } else if (st.active) {
      msg = `嵐 ${st.omni ? '全方位' : DIR_NAME[st.cur as number] + 'から'}・強さ ${st.str.toFixed(1)}・止むまで ${fmt(st.end - s.et)}${st.veer && s.et < st.veerAt ? ((st.dir2 as number) >= 0 ? `　${fmt(st.veerAt - s.et)}後に${DIR_NAME[st.dir2 as number]}へ！` : `　${fmt(st.veerAt - s.et)}後に左右どちらかへ回る`) : ''}`;
      col = '#ff8a6a';
    } else if (st.start >= 0) {
      msg = `嵐まで ${fmt(st.start - s.et)}　${st.omni ? '全方位' : DIR_NAME[st.dir1 as number] + 'から'}${veerTxt(st)}`;
      col = '#ffb04a';
    } else if (st.known) {
      msg = `予告: ${st.omni ? '全方位' : DIR_NAME[st.dir1 as number] + 'から'}${veerTxt(st)}　${fmt(st.startMin)}〜${fmt(st.startMax)}　強さ ${st.strKnown ? '' : '約'}${st.str.toFixed(1)}`;
      col = '#ffd84a';
    } else msg = `予告まで ${fmt(st.forecastAt - s.et)}（その間に木と岩を集める）`;
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = col;
    ctx.fillText(msg, 110, 18);
    // 材料・結晶・HP
    const p = s.player;
    let x = 110;
    const item = (id: 'wood' | 'stone' | 'crystal', n: number, label: string) => {
      drawMatIcon(ctx, x, 32, 20, id);
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#e8e8e8';
      ctx.fillText(`${label} ${n}`, x + 24, 42);
      x += 92;
    };
    item('wood', p.wood, '木');
    item('stone', p.stone, '石');
    item('crystal', p.crystals, '結晶');
    ctx.fillStyle = '#3a1a1a';
    ctx.fillRect(x, 35, 150, 14);
    const hk = p.hp / p.maxHp;
    ctx.fillStyle = hk > 0.5 ? '#5fd35f' : hk > 0.25 ? '#ffc94a' : '#ff4a4a';
    ctx.fillRect(x, 35, 150 * clamp01(hk), 14);
    ctx.fillStyle = '#fff';
    ctx.font = '12px sans-serif';
    ctx.fillText(`HP ${Math.ceil(p.hp)}${p.exposed && st.active ? '  晒されている！' : p.room > 0 ? `  部屋 ${p.room}マス` : ''}`, x + 4, 42);
    x += 170;
    ctx.fillStyle = '#e6b0ff';
    ctx.font = '13px sans-serif';
    ctx.fillText(`蓄え ${s.bank}　強化 ${s.upgrades.map((u) => UPGRADES[u].name).join('・') || 'なし'}`, x, 42);
    // 降下ごとの結果の点
    for (let e = 0; e < TUNE.exps; e++) {
      const r = s.results[e];
      ctx.fillStyle = !r ? '#444' : r.survived ? '#5fd35f' : '#ff4a4a';
      ctx.beginPath();
      ctx.arc(W - 90 + e * 16, 18, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    void now;
  }

  private drawBanner(s: GameState, now: number): void {
    if (s.phase !== 'expedition') {
      this.banners.get(now, 1, 1, s.tick * 100);
      return;
    }
    const b = this.banners.get(now, 2200 / Math.max(1, Math.sqrt(this.speed)), 6000, s.tick * 100);
    if (!b) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const k = b.k;
    const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.85 ? (1 - k) / 0.15 : 1;
    // 盤面の上端（HUD のすぐ下）に出す＝真ん中に重ねない
    const y = HUD + 30;
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.fillStyle = 'rgba(10,12,18,0.78)';
    ctx.fillRect(0, y - 20, W, 40);
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = b.b.color;
    ctx.fillText(b.b.text + (b.b.n > 1 ? ` ×${b.b.n}` : ''), W / 2, y + (1 - Math.min(1, a)) * 8);
    ctx.restore();
  }

  private drawLegendBar(): void {
    const ctx = this.ctx;
    const y = HUD + TUNE.H * TS;
    ctx.fillStyle = '#20232a';
    ctx.fillRect(0, y, this.canvas.width, FOOT);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { body: '#3a7bd5', tool: 'pick' }) },
      { label: '木（→木2）', draw: (c, x, yy, s) => drawTree(c, x, yy, s, 1, 1) },
      { label: '岩（→石2）', draw: (c, x, yy, s) => drawSmallRock(c, x, yy, s, 1, 1) },
      { label: '大岩（風よけ）', draw: (c, x, yy, s) => drawBoulder(c, x, yy, s, 1, 1, [false, false, false, false]) },
      { label: '結晶（持ち帰る）', draw: (c, x, yy, s) => drawCrystal(c, x, yy, s, 0) },
      { label: '木の壁', draw: (c, x, yy, s) => drawHutWall(c, x, yy, s, 1, 1, 1, 1) },
      { label: '石の壁', draw: (c, x, yy, s) => drawHutWall(c, x, yy, s, 2, 1, 1, 1) },
      { label: '発着場・迎え（?）', draw: (c, x, yy, s) => drawPad(c, x + s / 2, yy + s / 2, s * 0.45, false, 0) },
      { label: '嵐の向き', draw: (c, x, yy, s) => drawWindArrow(c, x + s / 2, yy + s / 2, s, 1, 1, false) },
    ];
    drawLegend(ctx, 8, y + 6, 22, items, this.canvas.width - 16);
  }

  private drawCamp(s: GameState): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.fillStyle = 'rgba(8,10,16,0.82)';
    ctx.fillRect(0, HUD, W, H - HUD - FOOT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 26px sans-serif';
    const last = s.results[s.results.length - 1];
    if (s.phase === 'over') {
      ctx.fillText(`5回の降下が終わった — 生還 ${s.metrics.survived}/5・持ち帰った結晶 ${s.metrics.bankTotal}`, W / 2, HUD + 120);
      ctx.font = '16px sans-serif';
      ctx.fillStyle = '#c8ccd4';
      ctx.fillText(`強化: ${s.upgrades.map((u) => UPGRADES[u].name).join('・') || 'なし'}　（R でもう一度）`, W / 2, HUD + 160);
      ctx.textAlign = 'left';
      this.cards = [];
      return;
    }
    ctx.fillText(`野営 — 降下 ${s.exp + 1} は${last?.survived ? `生還（結晶 +${last.crystals}）` : last?.cause === 'strand' ? '取り残された' : '嵐に呑まれた'}`, W / 2, HUD + 70);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#e6b0ff';
    ctx.fillText(`蓄え 結晶 ${s.bank}　— 強化を1つ選ぶ（1〜3 / クリック、Enter で買わずに次へ）　次の嵐の強さ 約${(strOf(s.exp + 1) * TUNE.strMul).toFixed(1)}`, W / 2, HUD + 102);
    this.cards = [];
    const cw = 250;
    const gap = 24;
    const x0 = W / 2 - (cw * 3 + gap * 2) / 2;
    s.offers.forEach((id, i) => {
      const u = UPGRADES[id];
      const x = x0 + i * (cw + gap);
      const y = HUD + 140;
      const ok = s.bank >= u.cost && !TUNE.noUpgrades;
      ctx.fillStyle = ok ? '#2a2f3a' : '#1c1e24';
      ctx.fillRect(x, y, cw, 170);
      ctx.strokeStyle = ok ? '#e6b0ff' : '#555';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cw, 170);
      ctx.fillStyle = ok ? '#fff' : '#888';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`${i + 1}. ${u.name}`, x + cw / 2, y + 34);
      ctx.font = '15px sans-serif';
      ctx.fillStyle = ok ? '#e6b0ff' : '#777';
      ctx.fillText(`結晶 ${u.cost}`, x + cw / 2, y + 66);
      ctx.fillStyle = ok ? '#d8dce4' : '#777';
      ctx.font = '13px sans-serif';
      // 「・」と「（」で折り返す
      const parts = u.desc.replace(/（/g, '\n（').replace(/・/g, '・\n').split('\n');
      const lines: string[] = [];
      for (const w of parts) {
        if (lines.length && (lines[lines.length - 1] + w).length <= 16) lines[lines.length - 1] += w;
        else lines.push(w);
      }
      lines.forEach((ln, li) => ctx.fillText(ln, x + cw / 2, y + 100 + li * 22));
      this.cards.push({ x, y, w: cw, h: 170, index: i });
    });
    this.skipRect = { x: W / 2 - 110, y: HUD + 330, w: 220, h: 40 };
    ctx.fillStyle = '#3a3f48';
    ctx.fillRect(this.skipRect.x, this.skipRect.y, this.skipRect.w, this.skipRect.h);
    ctx.fillStyle = '#fff';
    ctx.font = '15px sans-serif';
    ctx.fillText('買わずに次の降下へ（Enter）', W / 2, this.skipRect.y + 20);
    ctx.textAlign = 'left';
  }
}

/** 回る向きの字（v2: 回る先は嵐の中の風見の前触れまで分からない） */
/** 迎えの船の降りた所を言葉に（端の辺の名前） */
function podSide(s: GameState): string {
  const { x, y } = s.pod;
  if (x === s.pad.x && y === s.pad.y) return '発着場';
  return y === 0 ? '北の端' : y === s.H - 1 ? '南の端' : x === s.W - 1 ? '東の端' : x === 0 ? '西の端' : '発着場';
}

function veerTxt(st: GameState['storm']): string {
  if (!st.veer) return '';
  if ((st.dir2 as number) >= 0) return `→途中で${DIR_NAME[st.dir2 as number]}へ`;
  return '→途中で左右どちらかへ（嵐の中で分かる）';
}
