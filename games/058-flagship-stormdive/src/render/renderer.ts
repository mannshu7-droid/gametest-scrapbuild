/**
 * 058-flagship-stormdive の描画。core の state を読むだけ（core は触らない）。
 * 上は岩礁の上の小屋と空（嵐の雨・雹・風見）、下は横から見た海中の岩場。描画は requestAnimationFrame、ロジックは 10tps。
 * HUD に2つの時計: 酸素の帯（帰り分の赤い斜線）と、嵐までの帯（帰りの時間＋壁を重ねる時間）。
 */
import { T, ORE, ORE_NAME, DX, DY, FACES, FACE_NAME, WIND_NAME, type Face, type GameState } from '../core/types';
import { UPGRADES, TUNE, hardOf, hitsFor, priceOf, effW, estScale, swimCdOf, oreInfo, digO2At, buildCost, buildCd, layerMax, maxRowOf, scoreOf, divesPerDay } from '../core/game';
import {
  drawPlayer,
  tileDirt,
  tileRock,
  drawOreChunk,
  drawLegend,
  drawGuideArrow,
  drawDiverTank,
  oreOverlay,
  drawCracks,
  drawRubble,
  drawFallWarn,
  drawReefHut,
  drawStormRain,
  ORE_COLOR,
  type LegendItem,
} from './sprites';
import { Interp, Particles, Floaters, Shake, Flash, Light, BannerQueue, SmoothValue, clamp01, easeOutBack, fxRand } from './juice';

export const TS = 32;
const HUD = 96;
const VIEW_ROWS = 16;
const BAG_H = 50;
const LEG_H = 44;
export const M_PER_ROW = 2;

const LAYER_BASE: Record<number, string> = {
  [T.STONE]: '#6f7480',
  [T.HARD]: '#4c5361',
  [T.BASALT]: '#2d2f3d',
  [T.BEDROCK]: '#15161c',
};

/** 小屋の中のボタン（main.ts のクリック・タッチ用） */
export interface BaseButton {
  x: number;
  y: number;
  w: number;
  h: number;
  act: 'W' | 'E' | 'R' | 'repair' | 'dive';
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(170, 2.5);
  private parts = new Particles(800);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private cam = new SmoothValue(6, -6 * 32);
  private swingT = -1e9;
  private hammerT = -1e9;
  private lastTick = -1;
  private warnT = -1e9;
  private blackT = -1e9;
  private boltT = -1e9;
  private bubbleT = 0;
  private lossAcc = 0;
  private lastMoney = 0;
  /** 小屋の位置（世界の px、描いた時に更新） */
  private hutBox = { left: 0, right: 0, top: 0, ground: 0 };
  cards: { x: number; y: number; w: number; h: number; index: number }[] = [];
  skipRect: { x: number; y: number; w: number; h: number } | null = null;
  bagRects: { x: number; y: number; w: number; h: number; index: number }[] = [];
  baseButtons: BaseButton[] = [];
  speed = 1;
  readonly W: number;

  constructor(public canvas: HTMLCanvasElement) {
    this.W = TUNE.W * TS;
    canvas.width = this.W;
    canvas.height = HUD + VIEW_ROWS * TS + BAG_H + LEG_H;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  reset(): void {
    this.banners.clear();
    this.parts.clear();
    this.floats.clear();
    this.lastTick = -1;
    this.lossAcc = 0;
  }

  // ─────────────── 出来事を拾う ───────────────

  consume(s: GameState): void {
    if (s.tick === this.lastTick) return;
    this.lastTick = s.tick;
    const now = performance.now();
    const at = s.tick * 100;
    const cx = (x: number) => x * TS + TS / 2;
    const cy = (y: number) => y * TS + TS / 2;
    const hb = this.hutBox;
    const faceX = (f: string) => (f === 'W' ? hb.left : f === 'E' ? hb.right : (hb.left + hb.right) / 2);
    const faceY = (f: string) => (f === 'R' ? hb.top : (hb.top + hb.ground) / 2);
    // 嵐に吹き散らされた ¥（1秒ごとにまとめて数字に）
    if (s.storm.phase === 'storm' && s.money < this.lastMoney - 1e-9 && s.events.every((e) => e.kind !== 'build' && e.kind !== 'repair')) {
      this.lossAcc += this.lastMoney - s.money;
      if (s.tick % 10 === 0 && this.lossAcc >= 0.5) {
        const f = s.storm.dir || 'W';
        this.floats.add(faceX(f), faceY(f) - 10, `−¥${Math.round(this.lossAcc)} 飛ばされた`, '#ff7a6a', 15, 1.2);
        this.parts.emit(faceX(f), faceY(f), { count: 8, colors: ['#ffd84a', '#fff3a0'], speed: [80, 220], angle: f === 'W' ? 0 : f === 'E' ? Math.PI : -Math.PI / 2, spread: 0.9, life: [0.5, 1.1], size: [3, 5], shape: 'circle', gravity: 120 });
        this.lossAcc = 0;
      }
    }
    this.lastMoney = s.money;
    for (const e of s.events) {
      const X = cx(e.x);
      const Y = cy(e.y);
      switch (e.kind) {
        case 'hit': {
          this.swingT = now;
          const base = e.v === T.SAND ? '#c8a76a' : LAYER_BASE[e.v ?? T.STONE] ?? '#777';
          this.parts.emit(X, Y, { count: 5, colors: [base, '#ddd'], speed: [40, 120], life: [0.25, 0.5], size: [2, 4], gravity: 60, drag: 2.5 });
          this.flash.hit(`r${e.x},${e.y}`, now, 110);
          this.shake.add(0.04);
          break;
        }
        case 'break': {
          this.swingT = now;
          const base = e.v === T.SAND ? '#c8a76a' : LAYER_BASE[e.v ?? T.STONE] ?? '#777';
          this.parts.emit(X, Y, { count: 14, colors: [base, '#999', '#555'], speed: [60, 200], life: [0.4, 0.9], size: [3, 6], gravity: 90, drag: 2 });
          this.parts.emit(X, Y, { count: 6, colors: ['rgba(200,220,255,0.6)'], speed: [10, 40], life: [0.6, 1.1], size: [3, 6], shape: 'circle', gravity: -60, drag: 1 });
          this.shake.add(e.v === T.BASALT ? 0.16 : 0.08);
          break;
        }
        case 'ore': {
          const col = ORE_COLOR[e.ore ?? 1];
          this.parts.emit(X, Y, { count: 16, colors: [col, '#fff'], speed: [50, 160], life: [0.4, 0.9], size: [2, 4], shape: 'spark', drag: 2 });
          this.floats.add(X, Y - 10, `${ORE_NAME[e.ore ?? 1]} ¥${e.v}`, col, (e.ore ?? 1) >= ORE.GOLD ? 18 : 14, 1.1);
          if ((e.ore ?? 1) >= ORE.GEM) this.shake.add(0.2);
          break;
        }
        case 'oreFull':
          this.floats.add(X, Y - 10, `袋がいっぱい（${ORE_NAME[e.ore ?? 1]}を置いた）`, '#ffb0a0', 13, 1.4);
          break;
        case 'pickup':
          this.floats.add(X, Y - 10, `拾った ${ORE_NAME[e.ore ?? 1]} ¥${e.v}`, ORE_COLOR[e.ore ?? 1], 14, 1);
          break;
        case 'drop':
          this.floats.add(X, Y - 12, `捨てた ${ORE_NAME[e.ore ?? 1]} −¥${e.v}`, '#ff9a8a', 13, 1.1);
          this.parts.emit(X, Y + 6, { count: 6, colors: [ORE_COLOR[e.ore ?? 1], '#555'], speed: [20, 60], angle: Math.PI / 2, spread: 0.8, life: [0.6, 1.2], size: [3, 5], gravity: 140, drag: 1 });
          break;
        case 'washed':
          this.floats.add(X, Y - 18, `波が袋をさらった ${e.text}個 −¥${e.v}`, '#ff8a7a', 15, 1.4);
          this.parts.emit(X, Y, { count: 10, colors: ['rgba(230,245,255,0.9)', '#ffd84a'], speed: [40, 140], angle: -Math.PI / 2, spread: 2.4, life: [0.4, 0.9], size: [2, 4], shape: 'circle', gravity: 160 });
          break;
        case 'rough':
          this.floats.addMerge(X, Y - 14, `波が高くて上がれない（あと${Math.max(0, Math.ceil((s.storm.arrive + TUNE.stormLock - s.dayT) / 10))}秒）`, '#ffb0a0', 13, 0.8);
          this.parts.emit(X, Y - TS * 0.6, { count: 4, colors: ['rgba(230,245,255,0.9)'], speed: [40, 120], angle: Math.PI / 2, spread: 1.2, life: [0.2, 0.5], size: [2, 4], shape: 'circle', gravity: 200 });
          break;
        case 'pressure':
          this.floats.add(X, Y + 18, `水圧で降りられない（耐圧ボンベ ${s.upgrades.tank + 1}段が要る）`, '#9fd8ff', 13, 1.2);
          break;
        case 'warn':
          this.warnT = now;
          this.banners.push('帰り分の酸素を切った！ 浮上を', '#ff6b5a', 'warn', now, at);
          this.shake.add(0.2);
          break;
        case 'blackout':
          this.blackT = now;
          this.banners.push(`気絶… 袋（¥${e.v}）を失った　救助代 −¥${TUNE.rescue}`, '#ff4a4a', 'end', now, at);
          this.shake.add(0.6);
          break;
        case 'fallWarn':
          this.floats.add(X, Y - 14, '落石の前触れ！', '#ffd25a', 14, 1.2);
          this.parts.emit(X, Y - TS / 2, { count: 10, colors: ['#e1c896', '#bfa77a'], speed: [10, 40], angle: Math.PI / 2, spread: 0.6, life: [0.5, 1.0], size: [2, 3], gravity: 120, drag: 1 });
          this.shake.add(0.1);
          break;
        case 'fall': {
          const base = e.v === T.SAND ? '#c8a76a' : LAYER_BASE[e.v ?? T.STONE] ?? '#777';
          this.parts.emit(X, Y, { count: 22, colors: [base, '#8a7a60', '#555'], speed: [60, 220], life: [0.5, 1.0], size: [3, 7], gravity: 160, drag: 1.5 });
          this.shake.add(0.35);
          if (e.text === 'path') this.banners.push('帰り道が崩れた！ 掘って抜ける', '#ffb040', 'fall', now, at);
          break;
        }
        case 'spill':
          this.floats.add(X, Y - 12, e.text === 'lost' ? `${ORE_NAME[e.ore ?? 1]}がこぼれて沈んだ` : `こぼれた ${ORE_NAME[e.ore ?? 1]}（下で拾える）`, '#ffb0a0', 14, 1.6);
          break;
        case 'fallHit':
          this.blackT = now;
          this.floats.add(X, Y - 12, `落石に当たった −${e.v}`, '#ff6b5a', 15, 1.3);
          this.shake.add(0.5);
          break;
        case 'sell':
          if ((e.v ?? 0) > 0) {
            this.floats.add(cx(s.hutX), -TS * 1.6, `+¥${e.v}（金庫へ）`, '#ffd84a', 24, 1.8);
            this.parts.emit(cx(s.hutX), -TS, { count: 18, colors: ['#ffd84a', '#fff3a0'], speed: [60, 180], angle: -Math.PI / 2, spread: 1.4, life: [0.5, 1.1], size: [3, 5], shape: 'circle', gravity: 260 });
          }
          break;
        case 'deepest':
          this.banners.push(`初めて ${(e.v ?? 0) * M_PER_ROW}m に届いた！`, '#7fe0ff', `deep${e.v}`, now, at);
          break;
        case 'diveStart':
          this.parts.emit(cx(s.hutX), 0, { count: 14, colors: ['rgba(220,245,255,0.9)'], speed: [40, 120], angle: -Math.PI / 2, spread: 1.6, life: [0.4, 0.9], size: [2, 4], shape: 'ring', gravity: 80 });
          break;
        case 'build': {
          this.hammerT = now;
          this.flash.hit(`f${e.text}`, now, 350);
          const f = e.text ?? 'W';
          // v0.2.0: 同じ面に続けて重ねたら1つの字に足す（「+3枚 東（5枚）−¥9」）
          const nowN = s.hut[f as Face].length;
          const cost = e.v ?? 0;
          this.floats.addSum(faceX(f), faceY(f) - 14, `b${f}`, 1, '#ffe39a', 14, 1.4, 80, (q) => `+${q}枚 ${FACE_NAME[f as Face]}（${nowN}枚）−¥${q * cost}`);
          this.parts.emit(faceX(f), faceY(f), { count: 10, colors: ['#c89a5a', '#fff2c0'], speed: [40, 140], life: [0.3, 0.7], size: [2, 4], shape: 'spark', drag: 2 });
          this.shake.add(0.05);
          break;
        }
        case 'repair': {
          this.hammerT = now;
          this.flash.hit(`f${e.text}`, now, 250);
          const f = e.text ?? 'W';
          this.floats.addSum(faceX(f), faceY(f) - 8, `r${f}`, e.v ?? 0, '#9af09a', 13, 0.9, 80, (q) => `直した +${q}`);
          this.parts.emit(faceX(f), faceY(f), { count: 6, colors: ['#9af09a', '#fff'], speed: [30, 90], life: [0.2, 0.5], size: [2, 3], shape: 'spark', drag: 2 });
          break;
        }
        case 'layerBreak': {
          const f = e.text ?? 'W';
          this.parts.emit(faceX(f), faceY(f), { count: 18, colors: ['#94653a', '#5b3b1c', '#ccc'], speed: [80, 260], angle: f === 'W' ? 0 : f === 'E' ? Math.PI : Math.PI / 2, spread: 1.2, life: [0.5, 1.1], size: [3, 7], gravity: 200, drag: 1 });
          this.floats.add(faceX(f), faceY(f) - 20, `${FACE_NAME[f as Face]}の壁が1枚飛んだ（残り ${e.v}）`, '#ffb070', 15, 1.4);
          this.shake.add(0.3);
          break;
        }
        case 'breach':
          this.banners.push(`${FACE_NAME[(e.text ?? 'W') as Face]}が破られた！ 金庫が吹き散らされる`, '#ff4a3a', 'breach', now, at);
          this.shake.add(0.6);
          break;
        case 'forecast':
          this.banners.push(`嵐の予告: ${TUNE.fcDir ? WIND_NAME[(e.text ?? 'W') as Face] : '向きは不明'}・${TUNE.fcErr ? `${Math.round((s.storm.arriveMin - s.dayT) / 10)}〜${Math.round((s.storm.arriveMax - s.dayT) / 10)}秒後のどこか` : `${Math.round(TUNE.fcLead / 10)}秒後`}（強さ ${s.storm.rate}）`, '#ffd84a', 'fc', now, at);
          break;
        case 'regrow':
          this.banners.push(`嵐が海底をかき回した: 新しい鉱石 ${e.v}個（深い所ほど多い・水色の輪）`, '#8cf0ff', 'regrow', now, at);
          break;
        case 'omen':
          this.banners.push(TUNE.omenErr ? `嵐の前触れ（あと ${Math.round((s.storm.arriveMin - s.dayT) / 10)}〜${Math.round((s.storm.arriveMax - s.dayT) / 10)}秒）` : `嵐の前触れ（あと ${Math.round(TUNE.omenLead / 10)}秒）`, '#ffb040', 'omen', now, at);
          this.shake.add(0.1);
          break;
        case 'stormStart':
          this.banners.push(`嵐が来た！ ${WIND_NAME[(e.text ?? 'W') as Face]}`, '#ff6a4a', 'storm', now, at);
          this.boltT = now;
          this.shake.add(0.5);
          break;
        case 'late':
          this.banners.push(TUNE.stormLock ? `嵐に遅れた！ ${Math.round(TUNE.stormLock / 10)}秒は波で上がれない・無人の小屋は壁が ${TUNE.unattendK}倍速く飛ぶ` : '嵐の中に潜っている！ 海が荒れて酸素が速く減る', '#ff4a3a', 'late', now, at);
          this.shake.add(0.4);
          break;
        case 'veerWarn':
          this.banners.push(`風見が回る！ ${Math.round(TUNE.veerWarn / 10)}秒後に${FACE_NAME[(e.text ?? 'W') as Face]}へ`, '#ffe14a', 'veerw', now, at);
          this.shake.add(0.15);
          break;
        case 'veer':
          this.banners.push(`風が回った: ${WIND_NAME[(e.text ?? 'W') as Face]}`, '#ff8a4a', 'veer', now, at);
          this.boltT = now;
          this.shake.add(0.3);
          break;
        case 'stormEnd':
          this.banners.push((e.v ?? 0) > 0 ? `嵐が過ぎた　吹き散らされた ¥${e.v}` : '嵐が過ぎた　金庫は無事', (e.v ?? 0) > 0 ? '#ffb070' : '#9af09a', 'stormEnd', now, at);
          break;
        case 'dayStart':
          this.parts.clear();
          this.floats.clear();
          this.banners.clear();
          this.banners.push(`${e.v}日目（全${s.days}日）　ボンベ ${TUNE.tanksPerDay}本＋素潜り ${TUNE.shortTanks}回`, '#bfe8ff', `day${e.v}`, now, at);
          break;
        case 'buy':
          this.banners.push(`${UPGRADES[e.text as keyof typeof UPGRADES]?.name ?? ''} を買った`, '#ffd84a', 'buy', now, at);
          break;
        case 'over':
          this.banners.push(`おしまい　スコア ¥${e.v}`, '#ffd84a', 'end', now, at);
          break;
      }
    }
  }

  // ─────────────── 描く ───────────────

  draw(s: GameState, now: number, dt: number): void {
    const ctx = this.ctx;
    const Wpx = this.W;
    const viewH = VIEW_ROWS * TS;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const p = s.player;
    const ip = this.interp.get('p', p.x, p.y, now);
    const st = s.storm;
    const stormK = st.phase === 'storm' ? 1 : st.phase === 'omen' ? 0.45 : st.phase === 'forecast' ? 0.15 : 0;
    // カメラ: 小屋にいる間は空を広く、潜ったら自分を少し上寄りに
    const targetY = s.phase !== 'dive' ? -5 * TS : Math.max(-6 * TS, Math.min(s.H * TS - viewH, ip.y * TS - viewH * 0.4));
    const camY = this.cam.update(targetY, dt);
    const sh = this.shake.offset(now, 8);
    const sy = (wy: number) => HUD + wy - camY + sh.y;
    const sx = (wx: number) => wx + sh.x;

    ctx.save();
    ctx.fillStyle = '#05080f';
    ctx.fillRect(0, 0, Wpx, this.canvas.height);
    ctx.beginPath();
    ctx.rect(0, HUD, Wpx, viewH);
    ctx.clip();

    // 空（嵐が近いほど暗い）と海
    const surfY = sy(0);
    if (surfY > HUD) {
      const g = ctx.createLinearGradient(0, HUD, 0, surfY);
      const dk = stormK;
      g.addColorStop(0, mix('#f2a65a', '#1c2230', dk));
      g.addColorStop(1, mix('#ffd9a0', '#3a4556', dk));
      ctx.fillStyle = g;
      ctx.fillRect(0, HUD, Wpx, surfY - HUD);
      // 稲光
      const bk = clamp01(1 - (now - this.boltT) / 220);
      if (bk > 0 || (st.phase === 'storm' && Math.sin(now / 1700) > 0.995)) {
        ctx.fillStyle = `rgba(235,240,255,${0.5 * Math.max(bk, 0.6)})`;
        ctx.fillRect(0, HUD, Wpx, surfY - HUD);
      }
      // 雲
      ctx.fillStyle = `rgba(40,45,60,${0.25 + 0.55 * stormK})`;
      for (let k = 0; k < 6; k++) {
        const x0 = ((k * 191 + now / (st.phase === 'storm' ? 25 : 90) * (st.dir === 'E' ? -1 : 1)) % (Wpx + 300) + Wpx + 300) % (Wpx + 300) - 150;
        ctx.beginPath();
        ctx.ellipse(x0, HUD + 18 + (k % 3) * 14, 90, 18 + (k % 2) * 6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const seaTop = Math.max(HUD, surfY);
    const g2 = ctx.createLinearGradient(0, sy(0), 0, sy(s.H * TS));
    g2.addColorStop(0, mix('#2b8fc4', '#1d4a66', stormK));
    g2.addColorStop(0.35, '#145a86');
    g2.addColorStop(0.7, '#0a2e4c');
    g2.addColorStop(1, '#040f1d');
    ctx.fillStyle = g2;
    ctx.fillRect(0, seaTop, Wpx, HUD + viewH - seaTop);
    if (surfY > HUD - 10 && surfY < HUD + viewH) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const amp = 2.5 + 6 * (st.phase === 'storm' ? 1 : 0);
      for (let x = 0; x <= Wpx; x += 8) {
        const yy = surfY + Math.sin(x / 26 + now / (st.phase === 'storm' ? 160 : 420)) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    // マス
    const y0 = Math.max(0, Math.floor(camY / TS) - 1);
    const y1 = Math.min(s.H - 1, Math.ceil((camY + viewH) / TS) + 1);
    const freshSet = new Set(s.fresh);
    for (let y = y0; y <= y1; y++)
      for (let x = 0; x < s.W; x++) {
        const i = y * s.W + x;
        const t = s.tiles[i];
        const X = sx(x * TS);
        const Y = sy(y * TS);
        if (t === T.WATER) {
          if (s.loose[i]) drawOreChunk(ctx, X + TS / 2, Y + TS * 0.62 + Math.sin(now / 500 + x) * 1.5, TS * 0.3, ORE_COLOR[s.loose[i]]);
          continue;
        }
        if (t === T.SAND) {
          tileDirt(ctx, X, Y, TS, x, y);
          ctx.fillStyle = 'rgba(230,200,130,0.45)';
          ctx.fillRect(X, Y, TS, TS);
        } else tileRock(ctx, X, Y, TS, x, y, LAYER_BASE[t]);
        if (s.ore[i]) oreOverlay(ctx, X, Y, TS, x, y, s.ore[i], now);
        if (s.ore[i] && freshSet.has(i)) {
          // 嵐が運んできた新しい鉱石: 脈打つ水色の輪
          const k = 0.5 + 0.5 * Math.sin(now / 260 + i);
          ctx.strokeStyle = `rgba(140,240,255,${0.35 + 0.45 * k})`;
          ctx.lineWidth = 2;
          ctx.strokeRect(X + 2, Y + 2, TS - 4, TS - 4);
          ctx.lineWidth = 1;
        }
        if (s.rubble[i]) drawRubble(ctx, X, Y, TS, x, y);
        if (s.dmg[i] > 0) drawCracks(ctx, X, Y, TS, clamp01((s.dmg[i] * p.pick) / hardOf(t)), x, y);
        const fl = this.flash.level(`r${x},${y}`, now, 110);
        if (fl > 0) {
          ctx.fillStyle = `rgba(255,255,255,${0.45 * fl})`;
          ctx.fillRect(X, Y, TS, TS);
        }
        if (y > 0 && s.tiles[i - s.W] === T.WATER && t !== T.BEDROCK) {
          ctx.fillStyle = 'rgba(180,230,255,0.18)';
          ctx.fillRect(X, Y, TS, 2);
        }
      }

    // 層の境目と水圧の鍵
    ctx.font = 'bold 11px sans-serif';
    for (const [row, name] of [
      [TUNE.l1, `${TUNE.l1 * M_PER_ROW}m 岩（硬さ${TUNE.hStone}）・銀`],
      [TUNE.l2, `${TUNE.l2 * M_PER_ROW}m 硬い岩（${TUNE.hHard}）・金　水圧: 耐圧ボンベ1段`],
      [TUNE.l3, `${TUNE.l3 * M_PER_ROW}m 玄武岩（${TUNE.hBasalt}）・宝石　水圧: 耐圧ボンベ2段`],
    ] as [number, string][]) {
      const Y = sy(row * TS);
      if (Y < HUD || Y > HUD + viewH) continue;
      const locked = TUNE.pressureKey && row - 1 >= p.maxRow;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(2, Y - 8, ctx.measureText(name).width + 8, 15);
      ctx.fillStyle = locked ? '#ff9a8a' : 'rgba(220,235,255,0.9)';
      ctx.fillText(name, 6, Y + 3);
      if (locked) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,120,100,0.7)';
        ctx.setLineDash([8, 6]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, Y);
        ctx.lineTo(Wpx, Y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 小屋（岩礁の上）
    const hutCx = sx((s.hutX + 0.5) * TS);
    const flashes: Record<string, number> = {};
    for (const f of FACES) flashes[f] = this.flash.level(`f${f}`, now, 350);
    const warnFace = st.phase === 'forecast' || st.phase === 'omen' ? st.dir : '';
    const hb = drawReefHut(ctx, hutCx, surfY, TS * (s.phase === 'dive' ? 1.15 : 1.6), s.hut, {
      wind: st.phase === 'storm' ? st.dir : '',
      warn: warnFace,
      veer: st.veerWarned && !st.veered ? st.veerTo : '',
      flash: flashes,
      t: now,
      mortar: s.upgrades.mortar,
    });
    this.hutBox = { left: hb.left - sh.x, right: hb.right - sh.x, top: hb.top - HUD + camY - sh.y, ground: hb.ground - HUD + camY - sh.y };
    // 予告の向きの矢印（空に）
    if ((st.phase === 'forecast' || st.phase === 'omen' || st.phase === 'storm') && st.dir && surfY > HUD + 40) {
      const f = st.dir as Face;
      const ax = f === 'W' ? 40 : f === 'E' ? Wpx - 40 : hutCx;
      const ay = f === 'R' ? HUD + 22 : (hb.top + hb.ground) / 2;
      drawGuideArrow(ctx, ax, ay, f === 'W' ? 0 : f === 'E' ? Math.PI : Math.PI / 2, 22, now, st.phase === 'storm' ? '#ff6a4a' : '#ffd84a', 0);
    }

    // 帰り道と落石の前触れ
    const ratio = p.returnEst > 0 ? p.o2 / p.returnEst : 99;
    const lateSet = new Set<number>();
    const pathSet = new Set<number>();
    if (s.phase === 'dive' && p.y > 0) {
      const danger = ratio < 1.3 || this.deadlineK(s) < 0.15;
      const dotCol = danger ? `rgba(255,110,90,${0.55 + 0.35 * Math.sin(now / 120)})` : 'rgba(190,240,255,0.35)';
      const w = effW(p.bagW, s.upgrades.bag);
      let atI = p.y * s.W + p.x;
      let j = s.surfNext[atI];
      let ticks = Math.max(0, p.cd);
      for (let k = 0; k < 200 && j >= 0; k++) {
        const x = j % s.W;
        const y = (j / s.W) | 0;
        const dy = y - ((atI / s.W) | 0);
        if (s.tiles[j] !== T.WATER) ticks += Math.max(1, Math.ceil(hardOf(s.tiles[j]) / p.pick) - s.dmg[j]) * TUNE.digCd;
        ticks += swimCdOf(w, dy < 0 ? 0 : 2);
        pathSet.add(j);
        for (const f of s.falls) if (f.y * s.W + f.x === j && f.t <= ticks) lateSet.add(j);
        if (s.tiles[j] !== T.WATER) {
          ctx.strokeStyle = 'rgba(255,190,120,0.85)';
          ctx.lineWidth = 2.5;
          const X = sx(x * TS + TS / 2);
          const Y = sy(y * TS + TS / 2);
          ctx.beginPath();
          ctx.moveTo(X - 6, Y - 6);
          ctx.lineTo(X + 6, Y + 6);
          ctx.moveTo(X + 6, Y - 6);
          ctx.lineTo(X - 6, Y + 6);
          ctx.stroke();
          ctx.lineWidth = 1;
        } else {
          ctx.fillStyle = dotCol;
          ctx.beginPath();
          ctx.arc(sx(x * TS + TS / 2), sy(y * TS + TS / 2), (danger ? 3.5 : 2.5) + Math.min(2.5, y / 20), 0, Math.PI * 2);
          ctx.fill();
        }
        atI = j;
        j = s.surfNext[j];
      }
    }
    for (const f of s.falls) {
      const late = lateSet.has(f.y * s.W + f.x);
      const onPath = pathSet.has(f.y * s.W + f.x);
      drawFallWarn(ctx, sx(f.x * TS), sy(f.y * TS), TS, clamp01(f.t / (TUNE.fallDelay + TUNE.fallDelayR)), late, now, (f.t / 10).toFixed(1), !onPath);
    }

    // 自分（ダイバー）。小屋の中にいる間は戸口に立って金槌を振る
    const swing = clamp01(1 - (now - Math.max(this.swingT, this.hammerT)) / 220);
    const hurt = clamp01(1 - (now - this.blackT) / 600);
    let PX: number;
    let PY: number;
    if (s.phase === 'dive') {
      PX = sx(ip.x * TS + TS / 2);
      PY = sy(ip.y * TS + TS / 2);
      const face = p.face === 3 ? -1 : p.face === 1 ? 1 : ip.face;
      const heavy = p.bagCap > 0 ? clamp01(p.bagW / Math.min(p.bagCap, 30)) : 0;
      drawDiverTank(ctx, PX - face * TS * 0.28, PY - TS * 0.05, TS, face, p.o2 / p.o2Max);
      drawPlayer(ctx, PX, PY + Math.sin(now / 380) * 1.5 + heavy * 2, TS * 1.05, { face, body: '#2a6fd6', tool: 'pick', lamp: true, walk: ip.moving ? ip.walk : 0, swing, flash: hurt, idle: now });
    } else {
      PX = hutCx;
      PY = hb.ground - TS * 0.5;
      const ww = st.phase === 'storm' ? (st.dir === 'W' ? -1 : 1) : 1;
      drawPlayer(ctx, PX, PY, TS * 1.0, { face: ww, body: '#2a6fd6', tool: 'pick', walk: 0, swing, flash: hurt, idle: now });
    }
    this.bubbleT += dt;
    if (s.phase === 'dive' && p.y > 0 && this.bubbleT > 0.35) {
      this.bubbleT = 0;
      this.parts.emit(PX, PY - TS * 0.35, { count: 1 + (fxRand() < 0.4 ? 1 : 0), colors: ['rgba(220,245,255,0.85)'], speed: [15, 35], angle: -Math.PI / 2, spread: 0.5, life: [0.9, 1.6], size: [2, 4], shape: 'ring', gravity: -40, drag: 0.5 });
    }
    this.parts.draw(ctx, -sh.x, camY - HUD - sh.y);
    this.floats.draw(ctx, -sh.x, camY - HUD - sh.y);

    // 雨・雹（空の部分と海の浅い所）
    const rainFrom = st.phase === 'storm' ? (st.dir as string) : st.phase === 'omen' ? (st.dir as string) || 'W' : '';
    if (rainFrom) drawStormRain(ctx, 0, HUD, Wpx, Math.max(0, Math.min(viewH, surfY - HUD + 10)), rainFrom, st.phase === 'storm' ? 1 : 0.3, now);

    // 暗さ（深いほど暗く、ランプの所だけ明るい）
    if (s.phase === 'dive') {
      const depthK = clamp01((ip.y - 6) / 40);
      this.light.draw(ctx, 0, HUD, Wpx, viewH, 0.15 + 0.45 * depthK, '#01040c', [{ x: PX, y: PY - HUD, r: TS * (5.6 + 0.6 * Math.sin(now / 900)), power: 1, flicker: 0.05 }], now);
    }

    // 帰りが危ない（酸素か嵐）: 縁を赤く・上への矢印
    const dk = this.deadlineK(s);
    if (s.phase === 'dive' && p.y > 0 && (ratio < 1.3 || dk < 0.15)) {
      const k = Math.max(clamp01((1.3 - ratio) / 0.5), clamp01((0.15 - dk) / 0.15));
      const pulse = 0.5 + 0.5 * Math.sin(now / (ratio < 1 || dk <= 0 ? 90 : 160));
      const gg = ctx.createRadialGradient(Wpx / 2, HUD + viewH / 2, viewH * 0.3, Wpx / 2, HUD + viewH / 2, viewH * 0.75);
      gg.addColorStop(0, 'rgba(255,40,30,0)');
      gg.addColorStop(1, `rgba(255,40,30,${(0.15 + 0.3 * k) * (0.6 + 0.4 * pulse)})`);
      ctx.fillStyle = gg;
      ctx.fillRect(0, HUD, Wpx, viewH);
      drawGuideArrow(ctx, PX, PY - TS * 1.4, -Math.PI / 2, 22, now, '#ff8a6a', 20);
    }
    ctx.restore();

    // 潜っている間: 小屋の小窓（右上）
    if (s.phase === 'dive' && surfY < HUD + 30) this.drawHutInset(s, now);

    this.drawHud(s, now, ratio);
    if (s.phase === 'base' && !s.over) this.drawBaseBar(s, now);
    else this.drawBag(s);
    this.drawLegendRow();
    if (s.phase === 'camp' || s.over) this.drawCampPanel(s, now);
    else {
      this.cards = [];
      this.skipRect = null;
    }
    this.drawBanner(s, now);
  }

  /** 嵐の締め切りの余り（0〜1、0 以下は帰りが間に合わない）。予告前は窓の最初で見る */
  deadlineK(s: GameState): number {
    const st = s.storm;
    if (s.phase !== 'dive' || st.phase === 'done' || !TUNE.storm) return 1;
    if (st.phase === 'storm') return 0;
    const to = st.arriveMin - s.dayT;
    const need = s.player.returnTime + this.buildNeed(s).ticks;
    return clamp01((to - need) / 300) - (to < need ? 0.01 : 0);
  }

  /** 予告の風上を、嵐の強さに見合う枚数まで重ねる時間と ¥（予告前は 0） */
  buildNeed(s: GameState): { n: number; ticks: number; cost: number; face: Face | '' } {
    const st = s.storm;
    if ((st.phase !== 'forecast' && st.phase !== 'omen') || !st.dir) return { n: 0, ticks: 0, cost: 0, face: '' };
    const f = st.dir as Face;
    const need = Math.max(0, st.rate - (TUNE.repairHp / TUNE.repairCd) * 0.85) * TUNE.dur * 0.75;
    const n = Math.max(1, Math.ceil(need / s.hut.maxHp));
    const miss = Math.max(0, n - s.hut[f].length);
    return { n, ticks: miss * buildCd(f), cost: miss * buildCost(f), face: f };
  }

  private drawHutInset(s: GameState, now: number): void {
    const ctx = this.ctx;
    // 遅れた（嵐の中に潜っている）時は小窓を大きく: 自分がいない間に板が飛ぶのを見せる
    const big = s.storm.phase === 'storm';
    const w = big ? 300 : 200;
    const h = big ? 190 : 120;
    const x = this.W - w - 6;
    const y = HUD + 6;
    ctx.save();
    ctx.fillStyle = 'rgba(8,14,24,0.85)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = s.storm.phase === 'storm' ? '#ff6a4a' : '#4a5f7d';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.beginPath();
    ctx.rect(x + 2, y + 2, w - 4, h - 4);
    ctx.clip();
    const st = s.storm;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, st.phase === 'storm' ? '#1c2230' : '#e8a060');
    g.addColorStop(1, '#2b6f9a');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    drawReefHut(ctx, x + w / 2, y + h - 18, big ? 28 : 18, s.hut, {
      wind: st.phase === 'storm' ? st.dir : '',
      warn: st.phase === 'forecast' || st.phase === 'omen' ? st.dir : '',
      veer: st.veerWarned && !st.veered ? st.veerTo : '',
      t: now,
      mortar: s.upgrades.mortar,
    });
    if (st.phase === 'storm') drawStormRain(ctx, x, y, w, h - 18, st.dir as string, 0.8, now);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`小屋　西${s.hut.W.length}・屋根${s.hut.R.length}・東${s.hut.E.length}枚`, x + 6, y + 14);
    if (big) {
      ctx.fillStyle = '#ffb0a0';
      ctx.fillText(`無人の小屋: 板が ×${TUNE.unattendK} の速さで飛ぶ`, x + 6, y + 30);
    }
    ctx.restore();
  }

  private drawHud(s: GameState, now: number, ratio: number): void {
    const ctx = this.ctx;
    const p = s.player;
    const Wpx = this.W;
    const st = s.storm;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, Wpx, HUD);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8f0ff';
    ctx.textBaseline = 'middle';
    const where = s.phase === 'dive' ? `深さ ${p.y * M_PER_ROW}m` : s.phase === 'camp' ? '野営' : '小屋の中';
    ctx.fillText(`${Math.min(s.day + 1, s.days)}/${s.days}日目　${where}　${s.dive < TUNE.tanksPerDay ? `ボンベ 残り${TUNE.tanksPerDay - s.dive}本` : s.dive < divesPerDay() ? '素潜り（酸素半分）' : '潜りは今日おしまい'}`, 10, 13);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(`スコア ¥${scoreOf(s)}　金庫 ¥${Math.floor(s.money)}`, Wpx - 10, 13);
    ctx.textAlign = 'left';
    // 酸素の帯
    const bx = 10;
    const bw = Wpx - 20;
    const bh = 20;
    let by = 27;
    const frac = clamp01(p.o2 / p.o2Max);
    const est = clamp01(p.returnEst / p.o2Max);
    ctx.fillStyle = '#1b2a40';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = ratio < 1 ? '#ff4a3a' : ratio < 1.3 ? '#ffb040' : '#4fd0ff';
    ctx.fillRect(bx, by, bw * frac, bh);
    if (s.phase === 'dive' && p.y > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw * est, bh);
      ctx.clip();
      ctx.fillStyle = 'rgba(255,80,60,0.35)';
      ctx.fillRect(bx, by, bw * est, bh);
      ctx.strokeStyle = 'rgba(255,200,190,0.5)';
      for (let x = -bh; x < bw * est; x += 8) {
        ctx.beginPath();
        ctx.moveTo(bx + x, by + bh);
        ctx.lineTo(bx + x + bh, by);
        ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx + bw * est - 1.5, by - 3, 3, bh + 6);
      if (p.returnRisk > 0) {
        const rk = clamp01((p.returnEst + p.returnRisk) / p.o2Max);
        ctx.fillStyle = `rgba(255,170,40,${0.5 + 0.3 * Math.sin(now / 110)})`;
        ctx.fillRect(bx + bw * est, by + 3, bw * (rk - est), bh - 6);
      }
      // 向いている岩の鉱石を取ったら: 帰り分がどこまで伸びるか
      const fx = p.x + DX[p.face];
      const fy = p.y + DY[p.face];
      const fi = fy * s.W + fx;
      if (fx >= 0 && fy >= 0 && fx < s.W && fy < s.H && s.ore[fi] && s.tiles[fi] !== T.WATER) {
        const inf = oreInfo(s.ore[fi]);
        const w0 = effW(p.bagW, s.upgrades.bag);
        const w1 = effW(Math.min(p.bagCap, p.bagW + inf.w), s.upgrades.bag);
        const left = Math.max(1, Math.ceil(hardOf(s.tiles[fi]) / p.pick) - s.dmg[fi]);
        const after = p.returnEst * estScale(w0, w1) + left * digO2At(p.y, w0);
        const ok = p.o2 - left * digO2At(p.y, w0) > after;
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = ok ? 'rgba(255,255,255,0.95)' : 'rgba(255,90,70,0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx + bw * clamp01(after / p.o2Max), by - 4);
        ctx.lineTo(bx + bw * clamp01(after / p.o2Max), by + bh + 4);
        ctx.stroke();
        ctx.restore();
      }
    }
    const wk = clamp01(1 - (now - this.warnT) / 1500);
    if (wk > 0) {
      ctx.fillStyle = `rgba(255,255,255,${0.5 * wk * (0.5 + 0.5 * Math.sin(now / 60))})`;
      ctx.fillRect(bx, by, bw, bh);
    }
    ctx.strokeStyle = '#9ab';
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 3;
    const sec = (v: number) => Math.max(0, Math.round(v / Math.max(0.5, p.drain || 1) / 10));
    const txt =
      s.phase !== 'dive'
        ? `酸素 ${p.o2Max}（満タン）　水圧: ${maxRowOf(s.upgrades.tank, s.H) >= s.H ? 'どこまでも' : `${(maxRowOf(s.upgrades.tank, s.H) + 1) * M_PER_ROW}m まで`}`
        : p.y === 0
          ? `酸素 ${Math.round(p.o2)}　下へ潜る`
          : `酸素 ${Math.round(p.o2)}（約${sec(p.o2)}秒）｜帰り分 ${Math.round(p.returnEst)}${p.returnRisk > 0 ? `＋落石 ${Math.round(p.returnRisk)}` : ''}${ratio < 1 ? '　足りない！ 捨てて軽く' : ratio < 1.3 ? '　そろそろ帰る' : `　あと ${Math.round(p.o2 - p.returnEst)} 使える`}`;
    ctx.fillText(txt, bx + 8, by + bh / 2 + 1);
    ctx.shadowBlur = 0;
    // 嵐までの帯（2つ目の時計）
    by = 56;
    ctx.fillStyle = '#1b2a40';
    ctx.fillRect(bx, by, bw, bh);
    const SPAN = 600; // 帯の幅＝60秒
    const toX = (ticks: number) => bx + bw * clamp01(ticks / SPAN);
    let label = '';
    if (!TUNE.storm) label = '嵐なし（対照）';
    else if (st.phase === 'calm') {
      // 予告前: 来るかもしれない窓を斜線で
      const a = st.arriveMin - s.dayT;
      const b = st.arriveMax - s.dayT;
      ctx.save();
      ctx.beginPath();
      ctx.rect(toX(a), by, toX(b) - toX(a), bh);
      ctx.clip();
      ctx.fillStyle = 'rgba(255,200,80,0.18)';
      ctx.fillRect(toX(a), by, toX(b) - toX(a), bh);
      ctx.strokeStyle = 'rgba(255,210,120,0.45)';
      for (let x = toX(a) - bh; x < toX(b); x += 8) {
        ctx.beginPath();
        ctx.moveTo(x, by + bh);
        ctx.lineTo(x + bh, by);
        ctx.stroke();
      }
      ctx.restore();
      label = `嵐はまだ予告なし（${Math.max(0, Math.round(a / 10))}〜${Math.max(0, Math.round(b / 10))}秒後のどこか。予告は来る${Math.round(TUNE.fcLead / 10)}秒前）`;
    } else if (st.phase === 'forecast' || st.phase === 'omen') {
      // 早ければ来る時刻（to）まで塗り、来るかもしれない幅（to〜toMax）を斜線で
      const to = st.arriveMin - s.dayT;
      const toMax = st.arriveMax - s.dayT;
      ctx.fillStyle = st.phase === 'omen' ? '#ff9a40' : '#e0b040';
      ctx.fillRect(bx, by, toX(to) - bx, bh);
      if (toMax > to) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(toX(to), by, toX(toMax) - toX(to), bh);
        ctx.clip();
        ctx.fillStyle = st.phase === 'omen' ? 'rgba(255,154,64,0.35)' : 'rgba(224,176,64,0.3)';
        ctx.fillRect(toX(to), by, toX(toMax) - toX(to), bh);
        ctx.strokeStyle = 'rgba(255,230,160,0.6)';
        for (let x = toX(to) - bh; x < toX(toMax); x += 7) {
          ctx.beginPath();
          ctx.moveTo(x, by + bh);
          ctx.lineTo(x + bh, by);
          ctx.stroke();
        }
        ctx.restore();
      }
      const span = toMax > to ? `${Math.max(0, Math.ceil(to / 10))}〜${Math.max(0, Math.ceil(toMax / 10))}秒` : `${Math.max(0, Math.ceil(to / 10))}秒`;
      const bn = this.buildNeed(s);
      if (s.phase === 'dive') {
        // 帰りの時間（白）＋壁を重ねる時間（橙）を「早ければ来る時刻」から左へ
        const r = p.returnTime;
        const need = r + bn.ticks;
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(toX(Math.max(0, to - r)), by + 3, toX(to) - toX(Math.max(0, to - r)), bh - 6);
        ctx.fillStyle = 'rgba(255,120,60,0.6)';
        ctx.fillRect(toX(Math.max(0, to - need)), by + 3, toX(Math.max(0, to - r)) - toX(Math.max(0, to - need)), bh - 6);
        // 間に合う最後の時刻（ここで帰り始めれば、早く来ても間に合う）の縦線
        const lx = toX(Math.max(0, to - need));
        const pulse = 0.6 + 0.4 * Math.sin(now / 180);
        ctx.fillStyle = to - need <= 30 ? `rgba(255,80,60,${pulse})` : '#ffffff';
        ctx.fillRect(lx - 1.5, by - 4, 3, bh + 8);
        ctx.beginPath();
        ctx.moveTo(lx - 5, by - 8);
        ctx.lineTo(lx + 5, by - 8);
        ctx.lineTo(lx, by - 2);
        ctx.closePath();
        ctx.fill();
        const spare = Math.round((to - need) / 10);
        label = `嵐 ${WIND_NAME[st.dir as Face] ?? ''} ${span}後｜帰り ${Math.ceil(r / 10)}秒＋壁 ${Math.ceil(bn.ticks / 10)}秒${spare < 0 ? '　早く来たら間に合わない！' : `　最後の線まで ${spare}秒`}`;
      } else label = `嵐 ${WIND_NAME[st.dir as Face] ?? '（向きは不明）'} ${span}後のどこか（強さ ${st.rate}）${bn.n ? `　風上の目安 ${bn.n}枚（今 ${s.hut[bn.face as Face]?.length ?? 0}枚）` : ''}`;
    } else if (st.phase === 'storm') {
      const left = st.arrive + st.dur - s.dayT;
      ctx.fillStyle = '#ff5a4a';
      ctx.fillRect(bx, by, toX(left) - bx, bh);
      const f = st.dir as Face;
      const lockLeft = st.arrive + TUNE.stormLock - s.dayT;
      if (s.phase === 'dive' && lockLeft > 0) {
        // 遅れた: 上がれるまでの時間を白で重ねる
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(bx, by + 3, toX(lockLeft) - bx, bh - 6);
      }
      label = s.phase === 'dive'
        ? `${lockLeft > 0 ? `遅れた！ 上がれるまで ${Math.ceil(lockLeft / 10)}秒` : '遅れた！ 今なら上がれる'}｜無人の小屋 ×${TUNE.unattendK}｜${FACE_NAME[f]} ${s.hut[f].length}枚・嵐の残り${Math.ceil(left / 10)}秒`
        : `嵐の中 ${WIND_NAME[f]}（残り${Math.ceil(left / 10)}秒）　${FACE_NAME[f]} ${s.hut[f].length}枚${st.veerWarned && !st.veered ? `　風見: ${Math.ceil((st.veerAt - s.dayT) / 10)}秒後に${FACE_NAME[st.veerTo as Face]}へ回る！` : ''}`;
    } else label = '嵐は過ぎた';
    ctx.strokeStyle = '#9ab';
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 3;
    ctx.fillText(label, bx + 8, by + bh / 2 + 1);
    ctx.shadowBlur = 0;
    // 3日の嵐の結果の点
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#9fb3cc';
    const parts = s.storms.map((r, i) => `${i + 1}日目 ${r.lost > 0 ? `−¥${r.lost}` : '無事'}`);
    ctx.fillText(`${parts.join('　')}${parts.length ? '　' : ''}壁 −¥${s.metrics.wallSpend}　強化 ¥${s.metrics.upSpend}`, bx, 86);
    ctx.textBaseline = 'alphabetic';
  }

  /** 小屋の中: 重ねる・直す・潜るのボタン */
  private drawBaseBar(s: GameState, now: number): void {
    const ctx = this.ctx;
    const y = HUD + VIEW_ROWS * TS;
    ctx.fillStyle = '#111a28';
    ctx.fillRect(0, y, this.W, BAG_H);
    const st = s.storm;
    const cur = (st.phase === 'storm' ? st.dir : st.dir || '') as Face | '';
    // v0.2.0: 嵐の中は重ねるのが遅いので、かかる秒をボタンに出す（直すは +10・1秒）
    const inStorm = st.phase === 'storm';
    const sec = (f: Face) => `${Math.round((buildCd(f) * (inStorm ? TUNE.stormBuildK : 1)) / 10 * 10) / 10}秒`;
    const defs: { act: BaseButton['act']; label: string; sub?: string; ok: boolean; hot: boolean }[] = [
      { act: 'W', label: `← 西 ¥${buildCost('W')}（${s.hut.W.length}枚）`, sub: inStorm ? `嵐の中 ${sec('W')}` : sec('W'), ok: s.money >= buildCost('W'), hot: cur === 'W' || (st.veerWarned && st.veerTo === 'W') },
      { act: 'R', label: `↑ 屋根 ¥${buildCost('R')}（${s.hut.R.length}枚）`, sub: inStorm ? `嵐の中 ${sec('R')}` : sec('R'), ok: s.money >= buildCost('R'), hot: cur === 'R' || (st.veerWarned && st.veerTo === 'R') },
      { act: 'E', label: `→ 東 ¥${buildCost('E')}（${s.hut.E.length}枚）`, sub: inStorm ? `嵐の中 ${sec('E')}` : sec('E'), ok: s.money >= buildCost('E'), hot: cur === 'E' || (st.veerWarned && st.veerTo === 'E') },
      { act: 'repair', label: `R 直す${cur ? `（${FACE_NAME[cur]}）` : ''}`, sub: `+${TUNE.repairHp}・${TUNE.repairCd / 10}秒`, ok: true, hot: st.phase === 'storm' },
      { act: 'dive', label: `↓ 潜る（残り${Math.max(0, divesPerDay() - s.dive)}本）`, ok: s.dive < divesPerDay() && st.phase !== 'done' && st.phase !== 'storm', hot: false },
    ];
    const gap = 6;
    const bw = (this.W - gap * (defs.length + 1)) / defs.length;
    this.baseButtons = [];
    defs.forEach((d, i) => {
      const x = gap + i * (bw + gap);
      const yy = y + 6;
      const h = BAG_H - 12;
      ctx.fillStyle = !d.ok ? '#2a2a30' : d.hot ? `rgba(160,60,40,${0.75 + 0.25 * Math.sin(now / 160)})` : '#1d3a5a';
      ctx.fillRect(x, yy, bw, h);
      ctx.strokeStyle = d.ok ? (d.hot ? '#ffb070' : '#6f8fb5') : '#444';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, yy + 0.5, bw - 1, h - 1);
      ctx.fillStyle = d.ok ? '#fff' : '#888';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (d.sub) {
        ctx.fillText(d.label, x + bw / 2, yy + h / 2 - 7);
        ctx.font = '11px sans-serif';
        ctx.fillStyle = !d.ok ? '#777' : inStorm && d.act !== 'repair' && d.act !== 'dive' ? '#ffc09a' : '#bcd';
        ctx.fillText(d.sub, x + bw / 2, yy + h / 2 + 8);
      } else ctx.fillText(d.label, x + bw / 2, yy + h / 2);
      this.baseButtons.push({ x, y: yy, w: bw, h, act: d.act });
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = 1;
  }

  private drawBag(s: GameState): void {
    const ctx = this.ctx;
    const p = s.player;
    const y = HUD + VIEW_ROWS * TS;
    ctx.fillStyle = '#111a28';
    ctx.fillRect(0, y, this.W, BAG_H);
    this.baseButtons = [];
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#e8f0ff';
    ctx.textBaseline = 'middle';
    const cap = Math.min(p.bagCap, 99);
    const val = p.bag.reduce((a, b) => a + b.v, 0);
    ctx.fillText(`袋 ${p.bagW}/${cap}kg　¥${val}`, 8, y + BAG_H / 2);
    const x0 = 140;
    const cell = Math.min(22, (this.W - x0 - 10) / Math.max(cap, 1));
    this.bagRects = [];
    let cx = x0;
    p.bag.forEach((b, i) => {
      const w = b.w * cell;
      ctx.fillStyle = '#26364d';
      ctx.fillRect(cx + 1, y + 8, w - 2, BAG_H - 16);
      drawOreChunk(ctx, cx + w / 2, y + BAG_H / 2, Math.min(11, w * 0.35), ORE_COLOR[b.ore]);
      this.bagRects.push({ x: cx, y: y + 6, w, h: BAG_H - 12, index: i });
      cx += w;
    });
    ctx.strokeStyle = '#4a5f7d';
    for (let k = 0; k < cap; k++) ctx.strokeRect(x0 + k * cell + 0.5, y + 8.5, cell - 1, BAG_H - 17);
    ctx.textBaseline = 'alphabetic';
  }

  private drawLegendRow(): void {
    const ctx = this.ctx;
    const y = HUD + VIEW_ROWS * TS + BAG_H;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, y, this.W, LEG_H);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { tool: 'pick', lamp: true, body: '#2a6fd6' }) },
      { label: '砂', draw: (c, x, yy, s) => { tileDirt(c, x, yy, s, 1, 1); c.fillStyle = 'rgba(230,200,130,0.45)'; c.fillRect(x, yy, s, s); } },
      { label: '岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 1, 2, LAYER_BASE[T.STONE]) },
      { label: '硬い岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 2, 1, LAYER_BASE[T.HARD]) },
      { label: '玄武岩', draw: (c, x, yy, s) => tileRock(c, x, yy, s, 1, 1, LAYER_BASE[T.BASALT]) },
      { label: `銅¥${TUNE.vCopper}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[1]) },
      { label: `銀¥${TUNE.vSilver}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[2]) },
      { label: `金¥${TUNE.vGold}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[3]) },
      { label: `宝石¥${TUNE.vGem}`, draw: (c, x, yy, s) => drawOreChunk(c, x + s / 2, yy + s / 2, s * 0.42, ORE_COLOR[4]) },
      { label: '落石の前触れ', draw: (c, x, yy, s) => drawFallWarn(c, x, yy, s, 0.5, false, 0) },
      { label: '壁（1枚）', draw: (c, x, yy, s) => { c.fillStyle = '#a7743f'; c.fillRect(x + s * 0.3, yy, s * 0.4, s); c.strokeStyle = '#4b2f16'; c.strokeRect(x + s * 0.3, yy, s * 0.4, s); } },
      { label: '風上（予告は点線）', draw: (c, x, yy, s) => { c.save(); c.strokeStyle = '#ff5a4a'; c.lineWidth = 3; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x + s / 2, yy); c.lineTo(x + s / 2, yy + s); c.stroke(); c.restore(); } },
    ];
    drawLegend(ctx, 6, y + 3, 17, items, this.W - 12);
  }

  private drawCampPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    const Wpx = this.W;
    const top = HUD + 40;
    ctx.fillStyle = 'rgba(5,10,20,0.88)';
    ctx.fillRect(20, top, Wpx - 40, VIEW_ROWS * TS - 50);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd84a';
    ctx.font = 'bold 20px sans-serif';
    const r = s.storms[s.storms.length - 1];
    ctx.fillText(s.over ? `おしまい　スコア ¥${scoreOf(s)}` : `${s.day + 1}日目の嵐が過ぎた　${r && r.lost > 0 ? `吹き散らされた −¥${r.lost}` : '金庫は無事'}`, Wpx / 2, top + 32);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#cfe0f5';
    if (r) {
      const L = r.layers;
      ctx.fillText(`${WIND_NAME[r.dir]}${r.veerTo ? `→${FACE_NAME[r.veerTo]}へ回った` : ''}　来た時の壁 西${L[0]}・屋根${L[2]}・東${L[1]}枚　嵐の中で直した ${r.repairs}回・重ねた ${r.builds}枚${r.home ? '' : '　（潜っていて遅れた）'}`, Wpx / 2, top + 56);
    }
    // 日ごとの売上（潜りごと）と嵐の損
    const m = s.metrics;
    ctx.fillText(`売上 ¥${m.earned} − 壁 ¥${m.wallSpend} − 嵐 ¥${Math.round(m.stormLost)} − 救助 ¥${m.rescueSpend} ＝ スコア ¥${scoreOf(s)}　（強化に使った ¥${m.upSpend} は引かない）`, Wpx / 2, top + 78);
    if (!s.over && TUNE.regrow > 0) {
      ctx.fillStyle = '#8cf0ff';
      ctx.fillText(`次の朝: 嵐がかき回した海底に新しい鉱石 ${TUNE.regrow}個（掘った穴の壁に、深い所ほど多く良い物）`, Wpx / 2, top + 98);
      ctx.fillStyle = '#cfe0f5';
    }
    const bw = 30;
    const bx0 = Wpx / 2 - (s.results.length * (bw + 6)) / 2;
    const maxE = Math.max(30, ...s.results.map((q) => q.earned));
    s.results.forEach((q, i) => {
      const h = (Math.max(0, q.earned) / maxE) * 36;
      ctx.fillStyle = q.blackout ? '#ff5a4a' : q.inStorm ? '#ff9a40' : '#ffd84a';
      ctx.fillRect(bx0 + i * (bw + 6), top + 140 - h, bw, Math.max(2, h));
      ctx.fillStyle = '#cfe0f5';
      ctx.font = '11px sans-serif';
      ctx.fillText(`${q.day + 1}-${q.dive + 1}`, bx0 + i * (bw + 6) + bw / 2, top + 152);
    });
    this.cards = [];
    this.skipRect = null;
    if (s.over) {
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#cfe0f5';
      ctx.fillText('R でもう一度（次のシード）', Wpx / 2, top + 196);
      ctx.textAlign = 'left';
      return;
    }
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#e8f0ff';
    ctx.fillText(`金庫 ¥${Math.floor(s.money)}　強化（1〜3 / タップ、いくつでも）。次の嵐の壁の分は残す`, Wpx / 2, top + 182);
    const cw = (Wpx - 80) / 3;
    s.offers.forEach((id, i) => {
      const x = 30 + i * (cw + 10);
      const y = top + 196;
      const h = 124;
      const lv = s.upgrades[id];
      const pr = priceOf(lv);
      const got = s.bought.includes(id);
      const ok = s.money >= pr && !got;
      const pop = easeOutBack(clamp01((now % 100000) / 300));
      ctx.fillStyle = got ? '#2a4a2a' : ok ? '#1d3a5a' : '#2a2a30';
      ctx.fillRect(x, y, cw, h * pop);
      ctx.strokeStyle = got ? '#7fe07f' : ok ? '#ffd84a' : '#555';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cw, h);
      ctx.lineWidth = 1;
      ctx.fillStyle = ok || got ? '#fff' : '#888';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`${i + 1}. ${UPGRADES[id].name}`, x + cw / 2, y + 24);
      ctx.font = '11px sans-serif';
      ctx.fillText(UPGRADES[id].desc, x + cw / 2, y + 46);
      ctx.fillText(`段 ${lv} → ${lv + 1}`, x + cw / 2, y + 64);
      ctx.fillStyle = ok ? '#9fe0ff' : '#778';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(upgradeJump(s, id), x + cw / 2, y + 84);
      ctx.fillStyle = got ? '#7fe07f' : ok ? '#ffd84a' : '#c66';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(got ? '買った' : `¥${pr}${s.money >= pr ? '' : '（足りない）'}`, x + cw / 2, y + 110);
      this.cards.push({ x, y, w: cw, h, index: i });
    });
    const sk = { x: Wpx / 2 - 110, y: top + 334, w: 220, h: 34 };
    ctx.fillStyle = '#33415a';
    ctx.fillRect(sk.x, sk.y, sk.w, sk.h);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`${s.day + 2}日目へ出発（Enter）`, Wpx / 2, sk.y + 22);
    this.skipRect = sk;
    ctx.textAlign = 'left';
  }

  private drawBanner(s: GameState, now: number): void {
    const b = this.banners.get(now, 2000, 2500 * this.speed, s.tick * 100);
    if (!b) return;
    const ctx = this.ctx;
    const k = b.k;
    const a = k < 0.15 ? k / 0.15 : k > 0.8 ? (1 - k) / 0.2 : 1;
    const sc = easeOutBack(clamp01(k / 0.2));
    ctx.save();
    ctx.globalAlpha = clamp01(a);
    // 帯は盤面の下寄り（小屋と自分に重ねない）
    const y = HUD + VIEW_ROWS * TS - 46;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, y - 20, this.W, 40);
    ctx.translate(this.W / 2, y);
    ctx.scale(sc, sc);
    ctx.textAlign = 'center';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = b.b.color;
    ctx.fillText(b.b.text + (b.b.n > 1 ? ` ×${b.b.n}` : ''), 0, 8);
    ctx.restore();
  }
}

/** 野営のカード: 買うと何が変わるか */
function upgradeJump(s: GameState, id: string): string {
  const u = s.upgrades;
  if (id === 'pick') {
    const p = 1 + u.pick;
    return `玄武岩 ${hitsFor(T.BASALT, p)}→${hitsFor(T.BASALT, p + 1)}回・硬い岩 ${hitsFor(T.HARD, p)}→${hitsFor(T.HARD, p + 1)}回`;
  }
  if (id === 'tank') {
    const a = TUNE.o2 + TUNE.o2Tank * u.tank;
    const r0 = maxRowOf(u.tank, s.H);
    const r1 = maxRowOf(u.tank + 1, s.H);
    return `酸素 ${a}→${a + TUNE.o2Tank}・${r1 > r0 ? (r1 >= s.H ? '玄武岩（宝石）まで' : '硬い岩（金）まで') : '水圧はそのまま'}`;
  }
  if (id === 'bag') {
    const a = TUNE.bag + TUNE.bagUp * u.bag;
    return `袋 ${a}→${a + TUNE.bagUp}kg・重さの罰 −${TUNE.bagFloat * (u.bag + 1)}kg`;
  }
  return `壁1枚 ${layerMax(u.mortar)}→${layerMax(u.mortar + 1)}（今ある壁も）`;
}

/** 2色を k で混ぜる（#rrggbb） */
function mix(a: string, b: string, k: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * clamp01(k)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
