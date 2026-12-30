import { TUNE, isTiered, reachOf } from '../core/game';
import { GENERATORS, KINDS, KIND_NAME, MACHINE_STAT, SLOTS, STATS, STAT_NAME, TPS, type GameState, type Kind, type Stat } from '../core/types';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, glowFrame, hereMarker, lerp } from './juice';
import {
  drawAirTower,
  drawAmp,
  drawFusion,
  drawGrove,
  drawHeater,
  drawIceDrill,
  drawLegend,
  drawNoPower,
  drawPlayer,
  drawRangeBracket,
  drawShadow,
  drawSmallRock,
  drawSolar,
  drawTierBadge,
  drawTree,
  drawWindmill,
  drawWire,
  hash01,
  shade,
  tileDirt,
  tileOre,
  tileRock,
  tileSea,
} from './sprites';

export const CW = 1216;
export const CH = 770;
const SX = 32; // 置き場の左端
const SW = 48; // 置き場の幅
const HUD_H = 104;
const BASE_Y = 492; // 谷底の地面の y
const UNDER = 3; // 地下のタイルの段
const PANEL_Y = BASE_Y + 22 + UNDER * SW - 30;

export interface UiState {
  human: boolean;
  /** マウスが乗っている置き場（-1 = なし） */
  hover: number;
  /** マウスが乗っている下の帯のボタン（置く前に電気の届く範囲を見せる） */
  hoverKind: Kind | null;
  hoverBulk: boolean;
}

export const KIND_KEY: Record<Kind, string> = { heater: '1', airgen: '2', icedrill: '3', solar: '4', wind: '5', amp: '6', grove: '7', fusion: '8' };
export const STAT_COLOR: Record<Stat, string> = { heat: '#ff8a4a', air: '#8fd8ff', water: '#4f8dff' };
const STAGE_SKY: [string, string][] = [
  ['#5a2e22', '#b0644a'],
  ['#6a3c2c', '#c88a5c'],
  ['#5c6a8a', '#e0b88a'],
  ['#4a86c0', '#bfe0f0'],
  ['#2f7ad0', '#a8e0ff'],
  ['#1f64c8', '#9adcff'],
];
const STAGE_COLOR = ['#c07050', '#a8a050', '#8cc860', '#58b860', '#4fb0ff', '#7ef0a0'];

/** 大きな数を日本語の位で（万・億・兆） */
export function fmt(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? '−' : '';
  if (a < 1e4) return s + Math.floor(a).toLocaleString('ja-JP');
  const units: [number, string][] = [
    [1e16, '京'],
    [1e12, '兆'],
    [1e8, '億'],
    [1e4, '万'],
  ];
  for (const [u, name] of units) {
    if (a >= u) {
      const v = a / u;
      return s + (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.floor(v).toLocaleString('ja-JP')) + name;
    }
  }
  return s + String(Math.floor(a));
}

export function slotCx(i: number): number {
  return SX + i * SW + SW / 2;
}

export function groundY(h: number): number {
  return BASE_Y - h * 26;
}

interface Button {
  /** 建てるボタンの種類（まとめて型上げのボタンは bulk） */
  kind?: Kind;
  bulk?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  readonly ui: UiState = { human: true, hover: -1, hoverKind: null, hoverBulk: false };
  private interp = new Interp(200, 30);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private sky = new SmoothValue(1.2, 99);
  private lake = new SmoothValue(0.8, 99);
  private ixLog = new SmoothValue(6, 99);
  private swingT = 0;
  private lastTick = -1;
  private stageFlashT = -1e9;
  private buttons: Button[] = [];
  private now = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    canvas.width = CW;
    canvas.height = CH;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.lastTick = -1;
    this.sky.v = null;
    this.lake.v = null;
    this.ixLog.v = null;
  }

  /** 画面の座標 → 置き場か、下の帯のボタン */
  hit(x: number, y: number): { slot?: number; kind?: Kind; bulk?: boolean } {
    for (const b of this.buttons) if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.bulk ? { bulk: true } : { kind: b.kind };
    if (y > HUD_H && y < PANEL_Y && x >= SX && x < SX + SLOTS * SW) return { slot: Math.floor((x - SX) / SW) };
    return {};
  }

  /** 1 tick 進んだ後の出来事を拾って手応えにする */
  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = this.now;
    for (const e of s.events) {
      const i = e.slot ?? s.builder.x;
      const cx = slotCx(i);
      const fy = groundY(s.slots[i]?.h ?? 0);
      if (e.kind === 'build') {
        this.swingT = now;
        this.flash.hit('b' + i, now, 260);
        this.parts.emit(cx, fy - 4, { count: 16, colors: ['#9a7a5a', '#c8a880', '#6a5040'], speed: [40, 140], angle: -Math.PI / 2, spread: 2.2, life: [0.3, 0.7], size: [2, 4], gravity: 300, floor: fy });
        this.parts.emit(cx, fy - 30, { count: 8, colors: ['#fff6c0', '#ffd860'], speed: [60, 160], shape: 'spark', life: [0.2, 0.45], size: [2, 3] });
        const up = e.tier && e.tier > 1 ? `型${e.tier} ` : '';
        if (e.text === 'bulk') {
          // まとめて型上げ: 1 台ずつの字は出さず、作業者の上に「まとめて ×n」を 1 つ（addMerge で数える）
          this.floats.add(cx, fy - 70, `型${e.tier}`, '#ffe08a', 12, 0.9);
          this.flash.hit('bulkBtn', now, 220);
          const bx = slotCx(s.builder.x);
          this.floats.addMerge(bx, groundY(s.slots[s.builder.x].h) - 120, `まとめて型上げ ${KIND_NAME[e.what!]}`, '#ffe08a', 15, 1.4, 400);
        } else this.floats.add(cx, fy - 70, `${up}${KIND_NAME[e.what!]}`, '#ffffff', 14, 1.1);
        this.shake.add(0.08 + Math.min(0.25, (e.tier ?? 1) * 0.02));
      } else if (e.kind === 'replace') {
        this.parts.emit(cx, fy - 20, { count: 12, colors: ['#888', '#bbb'], speed: [30, 90], shape: 'smoke', life: [0.4, 0.9], size: [4, 8], gravity: -30 });
        if (e.text === 'swap') this.floats.addMerge(cx, fy - 90, '入れ替え（半分返る）', '#ffd27a', 12, 1.1);
      } else if (e.kind === 'gift') {
        this.floats.add(cx, fy - 110, '無料！', '#7effa0', 18, 1.4);
        this.parts.emit(cx, fy - 40, { count: 30, colors: ['#7effa0', '#ffffff', '#ffe060'], speed: [80, 220], shape: 'spark', life: [0.4, 0.9], size: [2, 4] });
      } else if (e.kind === 'deny') {
        this.floats.addMerge(cx, fy - 80, e.text ?? '置けない', '#ff8080', 13, 0.9);
      } else if (e.kind === 'stage') {
        const st = s.stages[e.stage!];
        const un = st.unlock ? `　${KIND_NAME[st.unlock]}が開いた（1 つ無料）` : '';
        // 早送りで前の段の帯が残らないように、古い段の帯は捨てる
        for (let k = 1; k < e.stage!; k++) this.banners.drop('stage' + k);
        if (e.stage! < 5) this.banners.push(`次は ${wantText(s.want)} を多く（熱:空気:水 = ${ratioText(s.want)}）`, '#e8eef6', 'want' + e.stage, now, s.tick * 100);
        this.banners.pushUrgent(`段 ${e.stage}「${st.name}」${un}`, STAGE_COLOR[e.stage!], 'stage' + e.stage, now, s.tick * 100);
        this.stageFlashT = now;
        this.shake.add(0.5);
        for (let k = 0; k < SLOTS; k += 2) {
          const q = s.slots[k];
          this.parts.emit(slotCx(k), groundY(q.h) - 4, { count: 6, colors: e.stage! >= 4 ? ['#9adcff', '#ffffff'] : ['#7ee070', '#c8f090', '#4fa850'], speed: [40, 160], angle: -Math.PI / 2, spread: 1.2, life: [0.6, 1.3], size: [2, 4], gravity: 120 });
        }
      } else if (e.kind === 'done') {
        this.banners.pushUrgent(s.won ? '緑の谷になった！' : '時間切れ', s.won ? '#7ef0a0' : '#ff9a7a', 'end', now, s.tick * 100);
      }
    }
    // 出力の手応え: 2 秒ごとに各機械の毎秒の出力を「+n」で
    if (s.tick % 20 === 0) {
      for (const q of s.slots) {
        if (!q.b || q.out <= 0) continue;
        const st = MACHINE_STAT[q.b.kind];
        const col = st ? STAT_COLOR[st] : '#9cf08a';
        this.floats.addSum(slotCx(q.i), groundY(q.h) - 60 - (q.i % 2) * 10, 'o' + q.i, q.out * 2, col, 11, 0.9, 10, (v) => '+' + fmt(v));
      }
    }
  }

  draw(s: GameState, now: number, dt: number): void {
    this.now = now;
    const ctx = this.ctx;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    ctx.save();
    ctx.fillStyle = '#0d1016';
    ctx.fillRect(0, 0, CW, CH);
    const off = this.shake.offset(now, 8);
    ctx.save();
    ctx.translate(off.x, off.y);
    this.drawScene(s, now);
    ctx.restore();
    this.drawHud(s, now);
    this.drawPanel(s, now);
    this.drawBanner(s, now);
    ctx.restore();
  }

  private drawScene(s: GameState, now: number): void {
    const ctx = this.ctx;
    const skyK = this.sky.update(s.stage, 1 / 60);
    const a = Math.floor(skyK);
    const f = skyK - a;
    const top = mix(STAGE_SKY[a][0], STAGE_SKY[Math.min(5, a + 1)][0], f);
    const bot = mix(STAGE_SKY[a][1], STAGE_SKY[Math.min(5, a + 1)][1], f);
    const g = ctx.createLinearGradient(0, HUD_H, 0, BASE_Y);
    g.addColorStop(0, top);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, HUD_H, CW, PANEL_Y - HUD_H);
    // 太陽
    ctx.fillStyle = skyK < 2 ? 'rgba(255,210,160,0.55)' : 'rgba(255,250,220,0.85)';
    ctx.beginPath();
    ctx.arc(CW - 140, HUD_H + 70, 28, 0, Math.PI * 2);
    ctx.fill();
    // 雲（段 3 から）
    if (skyK > 2.4) {
      ctx.fillStyle = `rgba(255,255,255,${0.5 * clamp01(skyK - 2.4)})`;
      for (let k = 0; k < 4; k++) {
        const x = ((now / 90 + k * 330) % (CW + 200)) - 100;
        const y = HUD_H + 40 + k * 22;
        ctx.beginPath();
        ctx.ellipse(x, y, 50, 12, 0, 0, Math.PI * 2);
        ctx.ellipse(x + 30, y - 6, 30, 10, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // 遠くの山（段で色が変わる）
    ctx.fillStyle = mix('#6a3a2e', '#3f7a4a', clamp01(skyK / 4));
    ctx.beginPath();
    ctx.moveTo(0, BASE_Y - 60);
    for (let x = 0; x <= CW; x += 32) ctx.lineTo(x, BASE_Y - 90 - 60 * Math.abs(Math.sin(x * 0.006 + 1.2)) - 25 * Math.sin(x * 0.021));
    ctx.lineTo(CW, BASE_Y);
    ctx.lineTo(0, BASE_Y);
    ctx.fill();
    // 遠くの木（段 3 から）
    if (skyK > 2.6) {
      const k = clamp01((skyK - 2.6) / 1.2);
      for (let i = 0; i < 26; i++) {
        if (hash01(i, 3, 7) > k) continue;
        const x = 20 + i * 46 + hash01(i, 1, 2) * 20;
        const y = BASE_Y - 70 - hash01(i, 5, 1) * 30;
        ctx.globalAlpha = 0.55;
        drawTree(ctx, x - 16, y - 16, 32, i, 9, Math.sin(now / 900 + i) * 0.5);
        ctx.globalAlpha = 1;
      }
    }
    // 地下の層
    for (let i = 0; i < SLOTS; i++) {
      const q = s.slots[i];
      const fy = groundY(q.h);
      const x = SX + i * SW;
      ctx.fillStyle = shade('#5a3a28', -0.1);
      ctx.fillRect(x, fy, SW, PANEL_Y - fy);
      let y = fy;
      tileDirt(ctx, x, y, SW, i, 0);
      y += SW;
      for (let r = 1; r < UNDER + 2 && y < PANEL_Y; r++, y += SW) {
        if (r === 1 && q.ground === 'hot') tileOre(ctx, x, y, SW, i, r, '#ff7a30');
        else if (r === 1 && q.ground === 'ice') tileOre(ctx, x, y, SW, i, r, '#9ae8ff');
        else tileRock(ctx, x, y, SW, i, r, r > 1 ? '#5c5c66' : '#707070');
      }
    }
    // 地表の線（苔・草）
    for (let i = 0; i < SLOTS; i++) {
      const q = s.slots[i];
      const fy = groundY(q.h);
      const x = SX + i * SW;
      ctx.fillStyle = mix('#8a4a30', '#4a9a3a', clamp01(skyK / 2.2));
      ctx.fillRect(x, fy - 3, SW, 5);
      if (skyK > 0.6) {
        const n = Math.floor(clamp01((skyK - 0.6) / 1.4) * 7);
        for (let k = 0; k < n; k++) {
          const gx = x + 4 + hash01(i, k, 4) * (SW - 8);
          const hh = 3 + hash01(i, k, 5) * (skyK > 1.6 ? 9 : 3);
          ctx.strokeStyle = skyK > 1.6 ? '#5cc04a' : '#6a8a3a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(gx, fy - 1);
          ctx.lineTo(gx + Math.sin(now / 500 + gx) * 2, fy - 1 - hh);
          ctx.stroke();
        }
      }
      if (skyK > 4.6 && !q.b) {
        ctx.fillStyle = ['#ff8ab0', '#ffe060', '#ffffff'][i % 3];
        ctx.beginPath();
        ctx.arc(x + 12 + (i % 3) * 8, fy - 8, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      // 地面の種類の印
      if (q.ground === 'hot') {
        const ph = (now / 1400 + i * 0.37) % 1;
        ctx.fillStyle = `rgba(255,190,150,${0.5 * (1 - ph)})`;
        ctx.beginPath();
        ctx.arc(x + 10 + Math.sin(ph * 5) * 3, fy - 6 - ph * 26, 4 + ph * 5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (q.ground === 'ridge') {
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.5;
        const ph = (now / 900 + i) % 1;
        ctx.beginPath();
        ctx.moveTo(x + ph * SW - 10, fy - 50);
        ctx.lineTo(x + ph * SW + 6, fy - 52);
        ctx.stroke();
      }
      if (q.ground === 'rock') drawSmallRock(ctx, x, fy - SW + 4, SW, i, 0);
    }
    // 湖（段 4 から、谷底に水が満ちる）
    const lv = this.lake.update(s.stage >= 4 ? 1 : 0, 1 / 60);
    if (lv > 0.01) {
      const wl = BASE_Y - lv * 30;
      for (let i = 0; i < SLOTS; i++) {
        const q = s.slots[i];
        const fy = groundY(q.h);
        if (fy <= wl) continue;
        ctx.globalAlpha = 0.75;
        ctx.save();
        ctx.beginPath();
        ctx.rect(SX + i * SW, wl, SW, fy - wl);
        ctx.clip();
        tileSea(ctx, SX + i * SW, wl, SW, i, 0, now, 0.3);
        ctx.restore();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(220,245,255,0.7)';
        ctx.beginPath();
        ctx.moveTo(SX + i * SW, wl + Math.sin(now / 400 + i) * 1.5);
        ctx.lineTo(SX + i * SW + SW, wl + Math.sin(now / 400 + i + 1) * 1.5);
        ctx.stroke();
      }
    }
    // 電気の網の届く範囲（地面の下の帯）
    for (const n of s.nets) {
      const k = n.demand > 0 ? Math.min(1, n.supply / n.demand) : 1;
      ctx.fillStyle = k >= 0.999 ? 'rgba(255,220,90,0.55)' : 'rgba(255,90,60,0.7)';
      const x0 = SX + n.from * SW + 3;
      const x1 = SX + (n.to + 1) * SW - 3;
      ctx.fillRect(x0, BASE_Y + 30, x1 - x0, 4);
      if (k < 0.999) {
        ctx.fillStyle = '#ffb0a0';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`電気 ${Math.round(k * 100)}%`, (x0 + x1) / 2, BASE_Y + 48);
      }
    }
    // 電線
    for (const q of s.slots) {
      if (!q.b || q.net < 0 || q.b.kind === 'grove' || ['solar', 'wind', 'fusion'].includes(q.b.kind)) continue;
      // 同じ網の一番近い発電の物
      let best = -1;
      for (const o of s.slots)
        if (o.b && ['solar', 'wind', 'fusion'].includes(o.b.kind) && o.net === q.net && (best < 0 || Math.abs(o.i - q.i) < Math.abs(best - q.i))) best = o.i;
      if (best < 0) continue;
      const o = s.slots[best];
      drawWire(ctx, slotCx(o.i), groundY(o.h) - 34, slotCx(q.i), groundY(q.h) - 30, q.run, now);
    }
    // 建物
    const lights: { x: number; y: number; r: number; power?: number; flicker?: number }[] = [];
    for (const q of s.slots) {
      if (!q.b) continue;
      const cx = slotCx(q.i);
      const fy = groundY(q.h);
      const fl = this.flash.level('b' + q.i, now, 260);
      const pop = fl > 0 ? 1 + 0.18 * Math.sin(fl * Math.PI) : 1;
      ctx.save();
      ctx.translate(cx, fy);
      ctx.scale(1, pop);
      ctx.translate(-cx, -fy);
      const t = now;
      const on = q.run;
      switch (q.b.kind) {
        case 'heater':
          drawHeater(ctx, cx, fy, SW, q.b.tier, on, t);
          if (on > 0) lights.push({ x: cx, y: fy - 24, r: 46 + q.b.tier * 3, flicker: 0.2 });
          break;
        case 'airgen':
          drawAirTower(ctx, cx, fy, SW, q.b.tier, on, t);
          break;
        case 'icedrill':
          drawIceDrill(ctx, cx, fy, SW, q.b.tier, on, t);
          break;
        case 'solar':
          drawSolar(ctx, cx, fy, SW, q.b.tier, t);
          break;
        case 'wind':
          drawWindmill(ctx, cx, fy, SW, q.b.tier, t * (q.ground === 'ridge' ? 1.8 : 1));
          break;
        case 'amp':
          drawAmp(ctx, cx, fy, SW, on, t);
          if (on > 0) lights.push({ x: cx, y: fy - 40, r: 60, power: 0.8 });
          break;
        case 'grove': {
          const grow = clamp01((s.tick - q.b.built) / TPS / 90);
          drawGrove(ctx, cx, fy, SW, grow, t);
          break;
        }
        case 'fusion':
          drawFusion(ctx, cx, fy, SW, t);
          lights.push({ x: cx, y: fy - 30, r: 120 });
          break;
      }
      ctx.restore();
      if (fl > 0) {
        ctx.fillStyle = `rgba(255,255,255,${0.35 * fl})`;
        ctx.fillRect(cx - SW / 2, fy - 80, SW, 80);
      }
      if (isTiered(q.b.kind)) drawTierBadge(ctx, cx + 15, fy - 86, q.b.tier);
      if (q.amp > 1.01) {
        ctx.fillStyle = '#e0b0ff';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`×${q.amp.toFixed(q.amp % 1 ? 1 : 0)}`, cx - 13, fy - 84);
      }
      if (q.b.kind !== 'grove' && !['solar', 'wind', 'fusion'].includes(q.b.kind) && q.run <= 0) drawNoPower(ctx, cx, fy - 54, now);
    }
    // 作業者
    const bd = s.builder;
    const p = this.interp.get('me', slotCx(bd.x), groundY(s.slots[bd.x].h), now);
    const swing = clamp01(1 - (now - this.swingT) / 380);
    if (this.ui.hover >= 0) {
      const hq = s.slots[this.ui.hover];
      glowFrame(ctx, SX + this.ui.hover * SW + 2, groundY(hq.h) - 96, SW - 4, 96, '#9ad8ff', 0.5, true);
    }
    const tq = s.slots[bd.target];
    if (bd.target !== bd.x) glowFrame(ctx, SX + bd.target * SW + 2, groundY(tq.h) - 96, SW - 4, 96, '#ffd84a', 0.5, true);
    else glowFrame(ctx, SX + bd.x * SW + 2, groundY(tq.h) - 96, SW - 4, 96, '#ffd84a', 0.5 + 0.5 * Math.sin(now / 260));
    drawShadow(ctx, p.x, p.y, 18);
    drawPlayer(ctx, p.x - 14, p.y - 30, 30, { face: bd.face, walk: p.walk, swing: bd.busy > 0 ? ((now / 140) % 1) : swing, tool: 'pick', idle: now, squash: swing * 0.1, body: '#e07a30' });
    hereMarker(ctx, p.x, p.y, 30, now);
    lights.push({ x: p.x, y: p.y - 18, r: 50, power: 0.7 });
    // 粒子・数字
    this.parts.draw(ctx, 0, 0);
    this.floats.draw(ctx, 0, 0);
    // 荒れ地の暗さ（段が上がるほど明るくなり、段 3 で消える）。暗さの上に置いた物の明かり
    const dark = 0.42 * clamp01(1 - skyK / 3);
    this.light.draw(ctx, 0, HUD_H, CW, PANEL_Y - HUD_H, dark, '#1a0c08', lights.map((l) => ({ ...l, y: l.y - HUD_H })), now);
    // 段が上がった瞬間の光
    const sf = clamp01(1 - (now - this.stageFlashT) / 700);
    if (sf > 0) {
      ctx.fillStyle = `rgba(255,255,230,${0.35 * sf})`;
      ctx.fillRect(0, HUD_H, CW, PANEL_Y - HUD_H);
    }
    // 電気の届く範囲の予告は暗さの上に（荒れ地でも読める）
    this.drawReach(s, now);
  }

  /**
   * 置く前に電気の届く範囲を地面に薄く出す（geme-list v0.35「届く範囲を置く前に表示する」）。
   * ボタンに指・マウスが乗っている発電の物 → はっきり。作業者が空き地にいる → 開いている発電の物を全部薄く。
   * 作業者の置き場が発電の物 → その範囲。
   */
  private drawReach(s: GameState, now: number): void {
    const ctx = this.ctx;
    const at = s.builder.target;
    const q = s.slots[at];
    let kinds: Kind[] = [];
    let strong = false;
    const hk = this.ui.hoverKind;
    if (hk && GENERATORS.includes(hk) && s.unlocked.includes(hk) && q.ground !== 'rock') {
      kinds = [hk];
      strong = true;
    } else if (q.b && GENERATORS.includes(q.b.kind)) {
      kinds = [q.b.kind];
      strong = true;
    } else if (!q.b && q.ground !== 'rock') kinds = GENERATORS.filter((k) => s.unlocked.includes(k));
    if (!kinds.length) return;
    kinds.sort((a, b) => reachOf(b) - reachOf(a));
    const pulse = 0.75 + 0.25 * Math.sin(now / 300);
    kinds.forEach((k, n) => {
      const r = reachOf(k);
      const from = Math.max(0, at - r);
      const to = Math.min(SLOTS - 1, at + r);
      // 地面（土のタイル）に色を重ねる
      for (let i = from; i <= to; i++) {
        const fy = groundY(s.slots[i].h);
        ctx.fillStyle = strong ? `rgba(255,232,120,${0.28 * pulse})` : 'rgba(255,232,120,0.10)';
        ctx.fillRect(SX + i * SW, fy - 2, SW, SW + 2);
      }
      // 地下に括弧と「±r」
      const by = BASE_Y + 62 + n * 16;
      const x0 = SX + from * SW + 4;
      const x1 = SX + (to + 1) * SW - 4;
      let label = `${KIND_NAME[k]} ±${r}`;
      if (strong) {
        // その範囲で今は電気の無い物（置けば届く物）を数える
        let dark = 0;
        for (let i = from; i <= to; i++) {
          const o = s.slots[i];
          if (o.b && !GENERATORS.includes(o.b.kind) && o.b.kind !== 'grove' && o.run < 0.999) dark++;
        }
        label = `${KIND_NAME[k]}の届く範囲 ±${r}${dark ? `　電気の足りない ${dark} 台に届く` : ''}`;
      }
      drawRangeBracket(ctx, x0, x1, by, label, strong, CW);
    });
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#10151e';
    ctx.fillRect(0, 0, CW, HUD_H);
    ctx.strokeStyle = '#2a3446';
    ctx.beginPath();
    ctx.moveTo(0, HUD_H - 0.5);
    ctx.lineTo(CW, HUD_H - 0.5);
    ctx.stroke();
    // 指数（なめらかに回る）
    const lg = this.ixLog.update(Math.log10(Math.max(1, s.index)), 1 / 60);
    const shown = Math.pow(10, lg);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9fb0c8';
    ctx.font = '14px sans-serif';
    ctx.fillText('指数（合計 × 釣り合い）', 16, 22);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText(fmt(shown), 16, 62);
    // 段の帯（次の段までを桁で）
    const st = s.stage;
    const x0 = 250;
    const w0 = 520;
    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = STAGE_COLOR[st];
    ctx.fillText(`段 ${st}「${s.stages[st].name}」`, x0, 24);
    if (st < 5) {
      const nx = s.stages[st + 1];
      const lo = Math.log10(Math.max(1, s.stages[st].at));
      const hi = Math.log10(nx.at);
      const k = clamp01((Math.log10(Math.max(1, s.index)) - lo) / (hi - lo));
      ctx.fillStyle = '#26303e';
      ctx.fillRect(x0, 32, w0, 16);
      ctx.fillStyle = STAGE_COLOR[st + 1];
      ctx.fillRect(x0, 32, w0 * k, 16);
      ctx.strokeStyle = '#5a6a80';
      ctx.strokeRect(x0 + 0.5, 32.5, w0, 16);
      ctx.fillStyle = '#e8eef6';
      ctx.font = '13px sans-serif';
      const sec = s.est.nextSec;
      const un = nx.unlock ? `・${KIND_NAME[nx.unlock]}が開く` : '';
      ctx.fillText(`次「${nx.name}」${fmt(nx.at)}${un}　${sec >= 0 ? `伸び方から あと ${Math.ceil(sec)} 秒` : '伸びていない（3 つとも要る）'}`, x0, 62);
    } else {
      ctx.fillStyle = '#7ef0a0';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText('緑の谷になった！', x0, 46);
    }
    // 3 つの値。棒 = 今の割合、▼ = 次の段が求める割合（棒の端が ▼ に届けば釣り合う）、△ = その次の段が求める割合。
    // v0.3.0: 求める割合は字（「熱:空気:水 = 3:1:1」の行）をやめ、棒の上の大きな ▼ と棒の下の △ だけで見せる
    let x = 800;
    const tot = Math.max(1e-9, s.stat.heat + s.stat.air + s.stat.water);
    const BW = 120;
    const full = 0.7;
    const zero = s.tick > 50 && STATS.some((o) => s.rate[o] > 0) ? STATS.filter((k) => s.rate[k] <= 0) : [];
    for (const k of STATS) {
      ctx.textAlign = 'left';
      ctx.fillStyle = STAT_COLOR[k];
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`${STAT_NAME[k]} ${fmt(s.stat[k])}`, x, 18);
      const share = s.stat[k] / tot;
      const by = 34;
      const bh = 14;
      ctx.fillStyle = '#26303e';
      ctx.fillRect(x, by, BW, bh);
      ctx.fillStyle = STAT_COLOR[k];
      ctx.fillRect(x, by, BW * Math.min(1, share / full), bh);
      // 毎秒の伸びは棒の中の右端に（名前の行と重ならない）
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'right';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(10,14,20,0.85)';
      ctx.strokeText(`+${fmt(s.rate[k])}/秒`, x + BW - 3, by + 11);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`+${fmt(s.rate[k])}/秒`, x + BW - 3, by + 11);
      ctx.textAlign = 'left';
      if (st < 5) {
        const low = s.est.low === k && s.tick > 0;
        const wx = x + BW * Math.min(1, s.want[k] / full);
        // ▼ 求める割合（足りない値は黄色で脈打つ）
        ctx.fillStyle = low ? `rgba(255,216,74,${0.7 + 0.3 * Math.sin(now / 200)})` : '#ffffff';
        ctx.beginPath();
        ctx.moveTo(wx - 7, by - 9);
        ctx.lineTo(wx + 7, by - 9);
        ctx.lineTo(wx, by - 1);
        ctx.fill();
        ctx.fillRect(wx - 1.5, by - 1, 3, bh + 2);
        // △ その次の段
        if (s.wantNext && st + 2 <= 5) {
          const nx2 = x + BW * Math.min(1, s.wantNext[k] / full);
          ctx.strokeStyle = 'rgba(255,255,255,0.75)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(nx2, by + bh + 2);
          ctx.lineTo(nx2 + 6, by + bh + 9);
          ctx.lineTo(nx2 - 6, by + bh + 9);
          ctx.closePath();
          ctx.stroke();
        }
        if (zero.includes(k)) {
          ctx.fillStyle = `rgba(255,120,100,${0.6 + 0.4 * Math.sin(now / 160)})`;
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText('毎秒 0＝部材が止まる', x, 69);
        } else if (low) {
          ctx.fillStyle = '#ffd84a';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText('▼ まで足りない', x, 69);
        }
      }
      x += 136;
    }
    if (st < 5) {
      ctx.fillStyle = '#7f8ea4';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`▼「${s.stages[st + 1].name}」が求める割合${s.wantNext && st + 2 <= 5 ? `　△ その次「${s.stages[st + 2].name}」` : ''}`, 800, 82);
    }
    // 下の行: 釣り合い・部材・時間・券
    ctx.font = '14px sans-serif';
    ctx.fillStyle = s.balance > 0.85 ? '#9cf08a' : s.balance > 0.6 ? '#ffd84a' : '#ff8a7a';
    ctx.fillText(`釣り合い ${Math.round(s.balance * 100)}%`, 16, 98);
    ctx.fillStyle = '#ffe08a';
    ctx.fillText(`部材 ${fmt(s.parts)}（+${fmt(s.partsRate)}/秒）`, 140, 98);
    ctx.fillStyle = '#b8c4d4';
    const sec = Math.floor(s.tick / TPS);
    ctx.fillText(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}　型の上限 ${s.maxTier}`, 680, 98);
    if (s.gift) {
      const p = 0.6 + 0.4 * Math.sin(now / 200);
      ctx.fillStyle = `rgba(126,255,160,${p})`;
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`無料券: ${KIND_NAME[s.gift]}を 1 つ（${KIND_KEY[s.gift]} で建てる）`, 800, 98);
    }
  }

  private drawPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    const y0 = PANEL_Y;
    ctx.fillStyle = '#121822';
    ctx.fillRect(0, y0, CW, CH - y0);
    ctx.strokeStyle = '#2a3446';
    ctx.beginPath();
    ctx.moveTo(0, y0 + 0.5);
    ctx.lineTo(CW, y0 + 0.5);
    ctx.stroke();
    this.buttons = [];
    const bw = 160;
    const bh = 54;
    const q = s.slots[s.builder.x];
    for (let n = 0; n < KINDS.length; n++) {
      const k = KINDS[n];
      const bx = 12 + (n % 4) * (bw + 8);
      const by = y0 + 10 + Math.floor(n / 4) * (bh + 8);
      this.buttons.push({ kind: k, x: bx, y: by, w: bw, h: bh });
      const open = s.unlocked.includes(k);
      const qt = s.est.here[k];
      const can = open && !!qt && s.parts >= qt.cost;
      const gift = s.gift === k;
      const hov = this.ui.hoverKind === k;
      ctx.fillStyle = gift ? '#1f4a2c' : can ? (hov ? '#2a3a50' : '#1f2a3a') : '#171c24';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = gift ? `rgba(126,255,160,${0.6 + 0.4 * Math.sin(now / 200)})` : can ? '#5a7aa0' : '#2c3440';
      ctx.lineWidth = gift ? 2.5 : 1.2;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.save();
      ctx.globalAlpha = open ? 1 : 0.35;
      ctx.beginPath();
      ctx.rect(bx + 2, by + 2, 42, bh - 4);
      ctx.clip();
      const t = now;
      const cx = bx + 23;
      const fy = by + bh - 4;
      const S = 34;
      if (k === 'heater') drawHeater(ctx, cx, fy, S, 1, 1, t);
      else if (k === 'airgen') drawAirTower(ctx, cx, fy, S * 0.8, 1, 1, t);
      else if (k === 'icedrill') drawIceDrill(ctx, cx, fy, S, 1, 1, t);
      else if (k === 'solar') drawSolar(ctx, cx, fy, S, 1, t);
      else if (k === 'wind') drawWindmill(ctx, cx, fy, S * 0.7, 1, t);
      else if (k === 'amp') drawAmp(ctx, cx, fy, S, 1, t);
      else if (k === 'grove') drawGrove(ctx, cx, fy, S, 1, t);
      else drawFusion(ctx, cx, fy, S, t);
      ctx.restore();
      ctx.textAlign = 'left';
      ctx.fillStyle = open ? '#e8eef6' : '#6a7480';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`${KIND_KEY[k]} ${KIND_NAME[k]}`, bx + 48, by + 20);
      ctx.font = '12px sans-serif';
      if (!open) {
        const si = s.stages.findIndex((x) => x.unlock === k);
        ctx.fillText(si >= 0 ? `段 ${si}「${s.stages[si].name}」で開く` : '（この環境では開かない）', bx + 48, by + 40);
      } else if (gift) {
        ctx.fillStyle = '#7effa0';
        ctx.fillText(`無料（型 ${qt?.tier ?? 1}）`, bx + 48, by + 40);
      } else if (!qt) {
        ctx.fillStyle = '#8a94a0';
        ctx.fillText(q.ground === 'rock' ? '岩には置けない' : `型の上限 ${s.maxTier}`, bx + 48, by + 40);
      } else {
        ctx.fillStyle = can ? '#ffe08a' : '#a07a6a';
        const verb = qt.upgrade ? '型上げ' : qt.replace ? '入れ替え' : '建てる';
        ctx.fillText(`${verb} 型${qt.tier} ${qt.cost < 0 ? '+' + fmt(-qt.cost) : fmt(qt.cost)}`, bx + 48, by + 40);
      }
      if (open && GENERATORS.includes(k)) {
        ctx.fillStyle = '#c8b070';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`±${reachOf(k)}`, bx + bw - 6, by + 14);
        ctx.textAlign = 'left';
      }
    }
    // まとめて型上げのボタン（v0.3.0: タッチでも押せるように下の帯に。B のキーと同じ）
    const kx = 12 + 4 * (bw + 8);
    const kh = 2 * bh + 8;
    const kw = 120;
    const kb = q.b ? s.est.bulk[q.b.kind] : null;
    const kcan = !!TUNE.bulk && !!kb && kb.n > 0;
    this.buttons.push({ bulk: true, x: kx, y: y0 + 10, w: kw, h: kh });
    const kp = this.flash.level('bulkBtn', now, 220);
    ctx.fillStyle = kcan ? (this.ui.hoverBulk ? '#4a3c1c' : '#3a2f18') : '#171c24';
    ctx.fillRect(kx, y0 + 10 + kp * 2, kw, kh);
    ctx.strokeStyle = kcan ? '#ffd84a' : '#2c3440';
    ctx.lineWidth = kcan ? 2 : 1.2;
    ctx.strokeRect(kx + 0.5, y0 + 10.5 + kp * 2, kw - 1, kh - 1);
    ctx.textAlign = 'center';
    ctx.fillStyle = kcan ? '#ffe08a' : '#6a7480';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('B まとめて', kx + kw / 2, y0 + 34);
    ctx.fillText('型上げ', kx + kw / 2, y0 + 52);
    // 上向きの矢印 3 つ（同じ種類が並んで上がる絵）
    for (let n = 0; n < 3; n++) {
      const ax = kx + kw / 2 - 24 + n * 24;
      const ay = y0 + 72 - (kcan ? ((now / 300 + n * 0.33) % 1) * 4 : 0);
      ctx.beginPath();
      ctx.moveTo(ax - 6, ay + 4);
      ctx.lineTo(ax, ay - 4);
      ctx.lineTo(ax + 6, ay + 4);
      ctx.stroke();
    }
    ctx.font = '11px sans-serif';
    if (!TUNE.bulk) ctx.fillText('（この環境では無い）', kx + kw / 2, y0 + 100);
    else if (!q.b) ctx.fillText('建てた物の上で', kx + kw / 2, y0 + 100);
    else if (!kb || !kb.n) ctx.fillText(`${KIND_NAME[q.b.kind]}: 上げられない`, kx + kw / 2, y0 + 100);
    else {
      ctx.fillText(`${KIND_NAME[q.b.kind]} ×${kb.n} 台`, kx + kw / 2, y0 + 96);
      ctx.fillText(fmt(kb.cost), kx + kw / 2, y0 + 112);
    }
    ctx.textAlign = 'left';
    // 右: 今の置き場の説明と凡例
    const rx = kx + kw + 14;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e8eef6';
    ctx.font = 'bold 14px sans-serif';
    const gname = { soil: '土', rock: '岩（置けない）', hot: '熱泉（発熱器 ×2）', ice: '氷脈（氷掘り ×2）', ridge: '尾根（風車 ×2・空気塔 ×1.5）' }[q.ground];
    const what = q.b ? `${KIND_NAME[q.b.kind]} 型${q.b.tier}${q.out > 0 ? `　毎秒 +${fmt(q.out)}` : ''}${q.b.kind !== 'grove' && q.run < 1 && !['solar', 'wind', 'fusion'].includes(q.b.kind) ? `　電気 ${Math.round(q.run * 100)}%` : ''}` : '空き';
    ctx.fillText(`置き場 ${q.i + 1}: ${gname}　${what}`, rx, y0 + 22, CW - rx - 10);
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#9fb0c8';
    ctx.fillText('←→ 歩く／1〜8 建てる／U 型上げ／X 外す', rx, y0 + 40, CW - rx - 10);
    ctx.fillText('同じ種類＝型上げ・別の種類＝入れ替え（半分返る）', rx, y0 + 55, CW - rx - 10);
    ctx.fillText('増幅塔＝両隣 ×2・ボタンの ±n＝電気の届く範囲', rx, y0 + 70, CW - rx - 10);
    const items = [
      { label: '作業者（自分）', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => drawPlayer(c, x, y - 2, z, { tool: 'pick', body: '#e07a30' }) },
      { label: '熱泉', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => tileOre(c, x, y, z, 1, 1, '#ff7a30') },
      { label: '氷脈', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => tileOre(c, x, y, z, 2, 1, '#9ae8ff') },
      { label: '土', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => tileDirt(c, x, y, z, 1, 1) },
      { label: '岩', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => tileRock(c, x, y, z, 1, 1) },
      { label: '電気なし', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => drawNoPower(c, x + z / 2, y + z / 2, 0) },
      { label: '型', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => drawTierBadge(c, x + z / 2, y + z / 2, 3) },
    ];
    drawLegend(ctx, rx, y0 + 80, 20, items, CW - rx - 10);
  }

  private drawBanner(s: GameState, now: number): void {
    const b = this.banners.get(now, 2600, 6000, s.tick * 100, 20000);
    if (!b) return;
    const ctx = this.ctx;
    const k = b.k;
    const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
    const y = lerp(HUD_H + 40, HUD_H + 120, Math.min(1, a));
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    ctx.fillStyle = 'rgba(10,14,20,0.78)';
    ctx.fillRect(0, y - 34, CW, 60);
    ctx.fillStyle = b.b.color;
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.b.text, CW / 2, y - 4);
    ctx.restore();
  }
}

/** 求める割合を「3:1:1」の字に */
function ratioText(w: Record<Stat, number>): string {
  const m = Math.min(w.heat, w.air, w.water);
  return STATS.map((k) => String(Math.round(w[k] / m))).join(':');
}

/** 求める割合で一番多い値の名前（「熱」「空気と水」「3 つを同じだけ」） */
function wantText(w: Record<Stat, number>): string {
  const mx = Math.max(w.heat, w.air, w.water);
  const top = STATS.filter((k) => w[k] > mx - 1e-9);
  return top.length === 3 ? '3 つを同じだけ' : top.map((k) => STAT_NAME[k]).join('と');
}

function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (v: number, sh: number) => (v >> sh) & 255;
  const r = Math.round(lerp(ch(pa, 16), ch(pb, 16), t));
  const g = Math.round(lerp(ch(pa, 8), ch(pb, 8), t));
  const bl = Math.round(lerp(ch(pa, 0), ch(pb, 0), t));
  return `rgb(${r},${g},${bl})`;
}
