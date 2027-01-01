import type { GameEvents, GameState } from '../core/types';
import { COUNTER_X, DEPOT_X, SHAFT_X, HUT_X, LAYER_NAME, ORE_NAME, SHAFT_NAME, STORE_X, TUNE, UPG_DESC, UPG_NAME, depthOf, layerHard, oreW, oreYen, rateOf } from '../core/game';
import {
  ORE_COLOR,
  drawCracks,
  drawHeadframe,
  drawHitTag,
  drawHouse,
  drawLegend,
  drawOreChunk,
  drawPickIcon,
  drawPlayer,
  drawRateStrip,
  drawSack,
  drawSellCounter,
  drawShadow,
  drawShaftSign,
  drawStorehouse,
  oreOverlay,
  tileDirt,
  tileGrass,
  tileRock,
  tileTunnel,
  type LegendItem, drawRangeBar } from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, RollReveal, Shake, SmoothValue, easeOutBack, hereMarker } from './juice';

const S = 32;
const VIEW_W = 25;
const VIEW_H = 17;
const HUD_H = 104;
const LEG_H = 60;
/** 層の岩の地の色（1 土は tileDirt） */
const LAYER_ROCK = ['#000', '#7a5634', '#7b7d84', '#565c6e', '#3b3452'];
const RATES = () => [rateOf(1), rateOf(2), rateOf(3), rateOf(4)];

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(170);
  private camX = new SmoothValue(8);
  private camY = new SmoothValue(8);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private lastSwing = -1e9;
  private lastHurt = -1e9;
  private storeFlash = -1e9;
  private sellRing = -1e9;
  private now = 0;
  private cam = { x: 0, y: 0 };
  private gameMs = 0;
  /** 判定の結果のカード（売る日の後に数秒出す） */
  private judgeCard: { at: number; j: NonNullable<GameEvents['judged']> } | null = null;
  /** 売った額の合計を 1 つの浮く字にまとめる */
  private sellSum = 0;
  /** 売る日の相場の発表の溜め（0.8 秒、数字が回って止まる） */
  private roll = new RollReveal();
  /** 最後に見た予報の幅（発表の回る範囲） */
  private fc: [number, number] = [0.5, 1.5];
  /** 溜めの後に出す帯 */
  private pendingBanner: { text: string; color: string; key: string; at: number } | null = null;
  private sellAt = -1e9;
  /** 朝の 3 本の坑の札のカード（出た時刻） */
  private morningAt = -1e9;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W * S;
    canvas.height = VIEW_H * S + HUD_H + LEG_H;
    this.ctx = canvas.getContext('2d')!;
  }

  reset(): void {
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.camX.v = null;
    this.camY.v = null;
    this.judgeCard = null;
    this.roll.cancel();
    this.pendingBanner = null;
  }

  /** 画面の px → ワールドのマス */
  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px + this.cam.x) / S - 0.5, y: (py - HUD_H + this.cam.y) / S - 0.5 };
  }

  private push_(text: string, color: string, key: string, now: number): void {
    this.banners.push(text, color, key, now, this.gameMs);
  }

  /** 1 tick の出来事を演出にする */
  consume(s: GameState, ev: GameEvents): void {
    const now = this.now || performance.now();
    this.gameMs = s.tick * 100;
    if (s.phase === 'mine') this.fc = [s.fcLo, s.fcHi];
    for (const h of ev.hits) {
      const wx = h.x * S + S / 2;
      const wy = h.y * S + S / 2;
      this.lastSwing = now;
      this.flash.hit(`t${h.x},${h.y}`, now, 110);
      const col = LAYER_ROCK[h.layer] ?? '#777';
      if (h.broke) {
        this.parts.emit(wx, wy, { count: h.ore ? 22 : 14, colors: [col, '#cbb79a', '#3a3029'], speed: [60, 190], life: [0.35, 0.8], size: [2, 5], drag: 3, gravity: 300 });
        this.parts.emit(wx, wy, { count: 6, colors: ['rgba(200,180,150,0.5)'], shape: 'smoke', speed: [10, 40], life: [0.5, 1], size: [8, 14] });
        this.shake.add(h.ore ? 0.18 + h.ore * 0.05 : 0.08 + h.layer * 0.03);
        if (h.ore) {
          const gem = ORE_COLOR[h.ore] ?? '#fff';
          this.parts.emit(wx, wy, { count: 10 + h.ore * 4, colors: [gem, '#ffffff'], shape: 'spark', speed: [80, 240], life: [0.3, 0.8], size: [2, 4] });
          // 同じ種類は近くで足して 1 つに（早送りで「+銅 ¥10」が積み重ならない）
          const k = h.ore;
          this.floats.addSum(wx, wy - 10, 'ore' + k, oreYen(k), gem, 14 + k, 1.2, S * 5, (v) => {
            const n = Math.max(1, Math.round(v / oreYen(k)));
            return n > 1 ? `+${ORE_NAME[k]} ×${n} ¥${Math.round(v)}（重さ ${n * oreW(k)}）` : `+${ORE_NAME[k]} ¥${oreYen(k)}（重さ ${oreW(k)}）`;
          });
        }
      } else {
        this.parts.emit(wx - (h.x - s.player.x) * 10, wy - (h.y - s.player.y) * 10, { count: 5, colors: [col, '#d8c8a8'], speed: [40, 120], life: [0.2, 0.45], size: [2, 3], drag: 4, gravity: 200 });
      }
    }
    for (const d of ev.deposits) {
      const wx = STORE_X * S + S / 2;
      const wy = s.surfY * S;
      if (d.n) {
        this.floats.add(wx, wy - 40, `倉庫へ ${d.n} 個（¥${d.yen}）`, '#ffe066', 18, 1.4);
        this.parts.emit(wx, wy - 10, { count: 8 + d.n * 3, colors: ['#ffd34a', '#b98a4e'], shape: 'square', speed: [50, 140], life: [0.4, 0.8], size: [2, 4], gravity: 300, angle: -Math.PI / 2, spread: 1.4 });
        this.shake.add(Math.min(0.3, 0.06 + d.yen / 900));
        this.storeFlash = now;
      }
      if (d.full) this.push_('倉庫が満杯！ 入らない分は袋に残る — 売って空けるか、持ったまま', '#ff8a6a', `full${s.cycle}.${s.day}`, now);
    }
    if (ev.sold.length) {
      let got = 0;
      for (const x of ev.sold) got += x.got;
      if (now - this.sellAt > 900) this.sellSum = 0;
      this.sellSum += got;
      this.sellAt = now;
      const r = ev.sold[0].rate;
      const wx = COUNTER_X * S + S / 2;
      const wy = s.surfY * S;
      this.floats.addMerge(wx, wy - 46, `売った +¥${Math.round(this.sellSum)}（${Math.round(r * 100)}%）`, r >= 0.999 ? '#ffd34a' : '#9ad8ff', 18, 1.3, 120);
      this.parts.emit(wx, wy - 20, { count: Math.min(40, 6 + ev.sold.length * 2), colors: ['#ffd34a', '#fff1a0'], shape: 'circle', speed: [60, 170], life: [0.5, 1], size: [2, 4], gravity: 260, angle: -Math.PI / 2, spread: 1.5 });
      this.sellRing = now;
      if (r < 0.999 && s.phase === 'mine') {
        const lost = ev.sold.reduce((a, x) => a + x.base - x.got, 0);
        this.floats.addMerge(wx, wy - 70, `売る日なら +¥${Math.round(lost)} 多かった`, '#ff9a8a', 12, 1.2, 120);
      }
    }
    if (ev.dayStart) {
      const d = ev.dayStart;
      // 場面が変わった: 前の日の「日暮れ」「満杯」「置いていかれた」の帯を下ろす
      this.banners.dropIf((k) => k.startsWith('dusk') || k.startsWith('full') || k.startsWith('sellday'));
      this.morningAt = performance.now();
      const r = rateOf(d.day);
      this.push_(
        `${d.cycle} 回目のノルマ・${d.day} 日目（残り ${4 - d.day} 日）　今日の売り値 ${Math.round(r * 100)}%　売る日の相場 ${Math.round(s.fcLo * 100)}〜${Math.round(s.fcHi * 100)}%` + (d.late ? '　（救助で朝が 15 秒遅れた）' : ''),
        '#9ad8ff',
        'day' + d.cycle + '.' + d.day,
        now,
      );
    }
    if (ev.dusk) {
      this.push_(ev.dusk >= 150 ? '日暮れまで 15 秒 — 地上へ上がらないと袋を失う' : 'あと 5 秒！', '#ffb070', `dusk${s.cycle}.${s.day}.${ev.dusk}`, now);
      this.lastHurt = now;
    }
    if (ev.dayEnd) {
      const d = ev.dayEnd;
      // 日が終わった: 掘った時の浮く字（早送りでまとめた「+銀 ×24」など）を下ろす
      this.floats.clear();
      if (d.left) {
        this.push_(`置いていかれた！ 袋の ¥${d.lost} を失い、明日の朝が遅れる`, '#ff6b6b', `left${s.tick}`, now);
        this.shake.add(0.6);
        this.lastHurt = now;
      } else if (d.day === 3) {
        this.banners.dropIf((k) => k.startsWith('dusk') || k.startsWith('full') || k.startsWith('day'));
        const m = s.rate;
        // 発表の溜め: 0.8 秒は予報の幅の中を数字が回り、止まってから帯を出す
        this.roll.start(m, now, this.fc[0], this.fc[1], 800);
        this.pendingBanner = {
          text: `売る日 — 今日の相場 ${Math.round(m * 100)}%${m >= 1 ? '（高い！）' : m < rateOf(3) ? `（3 日目の ${Math.round(rateOf(3) * 100)}% より安い…）` : ''}。ノルマに届くまで売る（残りは次へ）`,
          color: m >= 1 ? '#ffd34a' : '#ff9a8a',
          key: `sellday${s.cycle}`,
          at: now + 800,
        };
      }
    }
    if (ev.judged) {
      const j = ev.judged;
      this.roll.cancel();
      this.pendingBanner = null;
      this.banners.dropIf((k) => k.startsWith('sellday') || k.startsWith('dusk') || k.startsWith('full'));
      this.judgeCard = { at: now, j };
      if (j.passed) {
        this.push_(`ノルマ達成！ ¥${Math.round(j.sold)} / ¥${j.quota}　次のノルマ ¥${j.next}`, '#7dff9a', `pass${j.quota}`, now);
        this.shake.add(0.7);
        this.parts.emit((VIEW_W * S) / 2 + this.cam.x, this.cam.y + 80, { count: 60, colors: ['#7dff9a', '#ffd34a', '#ffffff'], shape: 'spark', speed: [120, 320], life: [0.6, 1.3], size: [2, 5], gravity: 120 });
      } else {
        this.push_(`ノルマに届かなかった ¥${Math.round(j.sold)} / ¥${j.quota}`, '#ff6b6b', 'end', now);
        this.shake.add(0.9);
      }
    }
    if (ev.bought) this.push_(`${UPG_NAME[ev.bought.id as keyof typeof UPG_NAME]} を買った（段 ${ev.bought.lv}、−${ev.bought.cost}）`, '#c9a0ff', 'buy' + ev.bought.id, now);
    if (ev.bagFull) this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 24, '袋がいっぱい！ 帰って預ける', '#ffb070', 13, 0.9, 50);
    if (ev.denied) this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 26, ev.denied, '#ff9a8a', 13, 1, 60);
  }

  draw(s0: GameState, now: number, dt: number): void {
    this.now = now;
    if (this.pendingBanner && now >= this.pendingBanner.at) {
      const b = this.pendingBanner;
      this.pendingBanner = null;
      this.push_(b.text, b.color, b.key, now);
      this.shake.add(0.35);
    }
    // 売る日の相場は発表の溜めの間だけ回る数字に（売り場の札・HUD の帯・売り場の表も同じ値）
    const s = s0.phase === 'sell' && this.roll.active(now) ? { ...s0, rate: this.roll.value(now, s0.rate) } : s0;
    const ctx = this.ctx;
    const W = this.canvas.width;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const p = s.player;
    const pi = this.interp.get('p', p.x, p.y, now);
    const maxX = s.w * S - VIEW_W * S;
    const maxY = s.h * S - VIEW_H * S;
    const tx = this.camX.update(Math.max(0, Math.min(maxX, pi.x * S + S / 2 - (VIEW_W * S) / 2)), dt);
    const ty = this.camY.update(Math.max(0, Math.min(maxY, pi.y * S + S / 2 - (VIEW_H * S) * 0.42)), dt);
    const sh = this.shake.offset(now, 8);
    this.cam = { x: tx, y: ty };
    ctx.fillStyle = '#0b0a09';
    ctx.fillRect(0, 0, W, this.canvas.height);
    const dayK = s.phase === 'mine' ? Math.min(1, s.dayTick / s.dayLen) : 1;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, VIEW_H * S);
    ctx.clip();
    ctx.translate(-tx + sh.x, HUD_H - ty + sh.y);
    // 空（朝の青 → 夕方の橙 → 夜）
    const skyH = (s.surfY + 1) * S;
    const g = ctx.createLinearGradient(0, 0, 0, skyH);
    const top = dayK < 0.6 ? '#4f8fd0' : dayK < 0.85 ? '#d07a4a' : '#1d1830';
    const bot = dayK < 0.6 ? '#bfe3ff' : dayK < 0.85 ? '#ffc58a' : '#53375a';
    g.addColorStop(0, top);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.fillRect(tx - S, 0, VIEW_W * S + 2 * S, skyH);
    // 太陽（日の進みで左から右へ沈む）
    const sunX = tx + (VIEW_W * S) * (0.1 + 0.8 * dayK);
    const sunY = S * 0.8 + Math.pow(dayK, 2) * S * 3;
    ctx.fillStyle = dayK < 0.85 ? '#fff1a8' : '#f0e0ff';
    ctx.beginPath();
    ctx.arc(sunX, sunY, S * 0.45, 0, Math.PI * 2);
    ctx.fill();

    const x0 = Math.max(0, Math.floor(tx / S) - 1);
    const y0 = Math.max(0, Math.floor(ty / S) - 1);
    const x1 = Math.min(s.w - 1, x0 + VIEW_W + 2);
    const y1 = Math.min(s.h - 1, y0 + VIEW_H + 2);
    for (let y = Math.max(y0, s.surfY); y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * s.w + x;
        const c = s.cell[i];
        const X = x * S;
        const Y = y * S;
        if (y === s.surfY) continue; // 地上の列は空の下に何も描かない（建物は後で）
        const l = s.layer[i];
        if (c === 3) {
          tileRock(ctx, X, Y, S, x, y, '#24222a');
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.fillRect(X, Y, S, S);
          if (y === s.surfY + 1) tileGrass(ctx, X, Y, S, x, y);
          continue;
        }
        if (c === 0 || c === 4) {
          tileTunnel(ctx, X, Y, S, x, y, c === 4, c === 0 && (x + y) % 3 === 0);
          continue;
        }
        if (l <= 1) tileDirt(ctx, X, Y, S, x, y);
        else tileRock(ctx, X, Y, S, x, y, LAYER_ROCK[l]);
        if (c === 2) oreOverlay(ctx, X, Y, S, x, y, s.ore[i], now / 1000);
        const max = layerHard(l) * (c === 2 ? TUNE.oreHard : 1);
        const dmg = max > 0 ? 1 - s.hp[i] / max : 0;
        if (dmg > 0) drawCracks(ctx, X, Y, S, dmg, x, y);
        const fl = this.flash.level(`t${x},${y}`, now, 110);
        if (fl > 0) {
          ctx.fillStyle = `rgba(255,255,255,${0.45 * fl})`;
          ctx.fillRect(X, Y, S, S);
        }
        if (y === s.surfY + 1) {
          ctx.fillStyle = '#4d8a3a';
          ctx.fillRect(X, Y, S, 5);
        }
      }
    // 層の境目の札（坑の左の壁に「石 ¥22」など）
    const ground = (s.surfY + 1) * S;
    for (const [k, sh0] of s.shafts.entries()) {
      for (let l = 2; l <= 4; l++) {
        const yy = s.surfY + 1 + (l - 1) * 8;
        if (yy > sh0.bottom) continue;
        const X = (sh0.x0 - 0.1) * S;
        const Y = yy * S;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(sh0.x0 * S, Y);
        ctx.lineTo((sh0.x1 + 1) * S, Y);
        ctx.stroke();
        ctx.restore();
        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = ORE_COLOR[l];
        ctx.textAlign = 'right';
        ctx.fillText(`${LAYER_NAME[l]}・${ORE_NAME[l]} ¥${oreYen(l)}`, X - 2, Y + 12);
      }
      void k;
    }
    // 地上の建物
    const fillK = s.shelfCap > 0 ? Math.min(1, s.stockW / s.shelfCap) : 0;
    drawHouse(ctx, HUT_X * S + S / 2, ground, S * 1.5, '#4a7ab8');
    drawStorehouse(ctx, STORE_X * S + S / 2, ground, S, fillK, Math.max(0, 1 - (now - this.storeFlash) / 500));
    drawSellCounter(ctx, COUNTER_X * S + S / 2, ground, S, s.rate, Math.max(this.roll.landed(now), 1 - (now - this.sellRing) / 600), now);
    if (s.phase === 'mine') this.drawCounterBoard(s, ground);
    // 坑の櫓と札
    let bestK = 0;
    for (const sh0 of s.shafts) if (!bestK || sh0.rich > s.shafts[bestK - 1].rich) bestK = s.shafts.indexOf(sh0) + 1;
    for (const [k, sh0] of s.shafts.entries()) {
      const cx = sh0.x * S + S / 2;
      const spin = p.x === sh0.x && p.y > s.surfY ? now / 200 : now / 2000;
      drawHeadframe(ctx, cx, ground, S, spin, 0);
      const gem = ORE_COLOR[Math.min(4, k === 0 ? 1 : k === 1 ? 2 : 4)];
      const left = Math.max(0, Math.round(sh0.left));
      drawShaftSign(ctx, cx, ground - S * 2.3, SHAFT_NAME[k + 1], sh0.rich, `深さ ${depthOf(k + 1)}・${sh0.steps} 歩・残り ¥${left}`, gem, k + 1 === bestK, 1.3);
    }
    // 隣の壁の打数の札
    if (s.phase === 'mine')
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (nx < 0 || ny < 0 || nx >= s.w || ny >= s.h) continue;
        const i = ny * s.w + nx;
        const c = s.cell[i];
        if (c !== 1 && c !== 2) continue;
        const left = Math.max(1, Math.ceil(s.hp[i] / s.power - 1e-9));
        const facing = p.face.dx === dx && p.face.dy === dy;
        let sub: { text: string; color: string } | null = null;
        if (c === 2) {
          const k = s.ore[i];
          sub = s.bagW + oreW(k) > s.bagCap ? { text: '袋に入らない', color: '#ff9a8a' } : { text: `${ORE_NAME[k]} ¥${oreYen(k)}`, color: ORE_COLOR[k] };
        }
        drawHitTag(ctx, nx * S + S / 2, ny * S + S / 2, left, facing, facing || c === 2 ? sub : null);
      }
    // 自分
    const swingK = Math.max(0, 1 - (now - this.lastSwing) / 260);
    const face = p.face.dx !== 0 ? p.face.dx : pi.face;
    const px = pi.x * S + S / 2;
    const py = pi.y * S + S / 2;
    drawShadow(ctx, px, pi.y * S + S * 0.92, S * 0.6);
    // 背中の袋（重さで大きく）
    const bagK = s.bagCap ? s.bagW / s.bagCap : 0;
    if (s.bagW > 0) drawSack(ctx, px - face * S * 0.28, py + S * 0.02, S * (0.45 + 0.35 * bagK), bagK);
    drawPlayer(ctx, px, py, S * 1.05, {
      face,
      tool: 'pick',
      lamp: true,
      walk: pi.walk,
      swing: swingK > 0 ? 1 - swingK : 0,
      squash: swingK > 0.6 ? -0.08 : s.bagW ? -0.04 * bagK : 0,
      idle: now,
      glow: s.bagW >= s.bagCap ? '#ffb070' : null,
    });
    // 袋の中身（頭上の粒）
    for (let k = 0; k < p.bag.length; k++) drawOreChunk(ctx, px - ((p.bag.length - 1) * 7) / 2 + k * 7, pi.y * S - 6, 3.2, ORE_COLOR[p.bag[k]] ?? '#fff');
    this.parts.draw(ctx, 0, 0);
    ctx.restore();

    // 地下の暗さ（深いほど暗く、日暮れはさらに暗い。自分のランプ・櫓・建物の明かりだけ抜く）
    const depthK = Math.max(0, Math.min(1, (pi.y - s.surfY) / 20));
    const duskK = s.phase === 'mine' ? Math.max(0, (dayK - 0.7) / 0.3) : 0.3;
    const dark = Math.min(0.85, 0.1 + depthK * 0.45 + duskK * 0.35);
    const spots = [
      { x: px - tx, y: py - ty + HUD_H, r: S * 4.8, power: 1, flicker: 0.05 },
      { x: STORE_X * S + S / 2 - tx, y: ground - S * 0.6 - ty + HUD_H, r: S * 3, power: 0.9, flicker: 0.08 },
      ...s.shafts.map((q) => ({ x: q.x * S + S / 2 - tx, y: ground - S - ty + HUD_H, r: S * 2.4, power: 0.8, flicker: 0.1 })),
    ];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, VIEW_H * S);
    ctx.clip();
    this.light.draw(ctx, 0, 0, W, this.canvas.height, dark, '#05060c', spots, now);
    ctx.translate(-tx + sh.x, HUD_H - ty + sh.y);
    this.floats.draw(ctx, 0, 0);
    ctx.restore();
    this.drawHud(s, now);
    this.drawLegend(s);
    if (s.phase === 'sell' || (s.phase === 'over' && this.judgeCard && !this.judgeCard.j.passed)) this.drawSellPanel(s, now);
    if (s.phase === 'shop') this.drawShop(s, now);
    // 帯の文字
    const bn = this.banners.get(now, 2600, 6000, s.tick * 100, 6000);
    if (bn) {
      const k = bn.k;
      const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.8 ? (1 - k) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, a));
      ctx.font = 'bold 19px sans-serif';
      const txt = bn.b.text + (bn.b.n > 1 ? ` ×${bn.b.n}` : '');
      const tw = Math.min(W - 10, ctx.measureText(txt).width + 40);
      // 帯は盤面の下の方に（上の坑の札と、真ん中の自分を隠さない）
      const by = HUD_H + VIEW_H * S - 34;
      ctx.fillStyle = 'rgba(10,10,16,0.86)';
      ctx.fillRect(W / 2 - tw / 2, by - 20, tw, 40);
      ctx.strokeStyle = bn.b.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(W / 2 - tw / 2, by - 20, tw, 40);
      ctx.fillStyle = bn.b.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, W / 2, by + 1, W - 30);
      ctx.restore();
    }
    // 朝のカード: 3 本の坑の ★・深さ・歩数と売る日の相場の予報を大きく 2 秒（ゲームの時刻でも 4 秒で下ろす）
    const mk = (now - this.morningAt) / 2200;
    if (s.phase === 'mine' && mk >= 0 && mk < 1 && s.dayTick < 60) {
      const a = mk < 0.12 ? easeOutBack(mk / 0.12) : mk > 0.8 ? (1 - mk) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, a));
      const cw = 190;
      const chh = 96;
      const x0 = W / 2 - (cw * 3 + 20) / 2;
      const y0 = HUD_H + 18;
      for (const [k, sh0] of s.shafts.entries()) {
        const x = x0 + k * (cw + 10);
        const gold = sh0.rich >= 3;
        ctx.fillStyle = 'rgba(10,10,16,0.9)';
        ctx.fillRect(x, y0, cw, chh);
        ctx.strokeStyle = gold ? '#ffd34a' : '#8a8f9a';
        ctx.lineWidth = gold ? 3 : 1.5;
        ctx.strokeRect(x, y0, cw, chh);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillStyle = ORE_COLOR[k === 0 ? 1 : k === 1 ? 2 : 4];
        ctx.fillText(SHAFT_NAME[k + 1], x + cw / 2, y0 + 18);
        ctx.font = 'bold 30px sans-serif';
        ctx.fillStyle = gold ? '#ffd34a' : sh0.rich === 2 ? '#e8e8e8' : '#8a8a92';
        ctx.fillText('★'.repeat(sh0.rich) + '☆'.repeat(3 - sh0.rich), x + cw / 2, y0 + 50);
        ctx.font = '14px sans-serif';
        ctx.fillStyle = '#c8ccd4';
        ctx.fillText(`深さ ${depthOf(k + 1)}・地上から ${sh0.steps} 歩`, x + cw / 2, y0 + 80);
      }
      ctx.font = 'bold 16px sans-serif';
      ctx.fillStyle = 'rgba(10,10,16,0.9)';
      ctx.fillRect(x0, y0 + chh + 4, cw * 3 + 20, 28);
      ctx.fillStyle = '#ffd34a';
      ctx.fillText(`売る日の相場の予報 ${Math.round(s.fcLo * 100)}〜${Math.round(s.fcHi * 100)}%（当たりは必ずこの中・日ごとに狭まる）`, W / 2, y0 + chh + 18);
      ctx.restore();
    }
    // 帰り分ぎりぎりの縁
    const leftT = s.dayLen - s.dayTick;
    const lowK = s.phase === 'mine' && p.y > s.surfY && leftT < s.homeTicks * 1.15 + 40 ? 0.5 + 0.5 * Math.sin(now / 140) : Math.max(0, 1 - (now - this.lastHurt) / 800);
    if (lowK > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,70,70,${0.55 * lowK})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(5, HUD_H + 5, W - 10, VIEW_H * S - 10);
      ctx.restore();
    }
    if (s.phase === 'mine') hereMarker(ctx, px - tx + sh.x, pi.y * S + S - ty + HUD_H + sh.y, S, now);
    if (s.over) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, HUD_H + VIEW_H * S - 70, W, 70);
      ctx.fillStyle = '#ffe066';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      const m = s.metrics;
      ctx.fillText(`終わり — 越えたノルマ ${m.quotas} 回（点 ${m.score.toFixed(2)}）　掘った ¥${Math.round(m.dug)}・売った ¥${Math.round(m.sold)}`, W / 2, HUD_H + VIEW_H * S - 40);
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#ddd';
      ctx.fillText(`早く売って捨てた差額 ¥${Math.round(m.earlyLoss)}・置いていかれ ${m.leftBehind} 回・Enter でもう一度`, W / 2, HUD_H + VIEW_H * S - 16);
      ctx.restore();
    }
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    ctx.save();
    ctx.fillStyle = '#121016';
    ctx.fillRect(0, 0, W, HUD_H);
    ctx.textBaseline = 'middle';
    // 1 行目: ノルマの棒
    const qk = Math.min(1, s.sold / Math.max(1, s.quota));
    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = '#ffe066';
    ctx.textAlign = 'left';
    ctx.fillText(`${s.cycle} 回目のノルマ`, 10, 16);
    const bx = 130;
    const bw = 330;
    ctx.fillStyle = '#2a2630';
    ctx.fillRect(bx, 7, bw, 18);
    // 在庫を今日の率で売った時の見込み（薄い）と、売る日の 100% の見込み（点線）
    const stockYen = s.stock.reduce((a, n, k) => a + n * oreYen(k), 0);
    const nowK = Math.min(1, (s.sold + stockYen * s.rate) / Math.max(1, s.quota));
    const fullK = Math.min(1, (s.sold + stockYen * (s.phase === 'mine' ? (s.fcLo + s.fcHi) / 2 : s.rate)) / Math.max(1, s.quota));
    ctx.fillStyle = 'rgba(255,211,74,0.22)';
    ctx.fillRect(bx, 7, bw * fullK, 18);
    ctx.fillStyle = 'rgba(255,211,74,0.4)';
    ctx.fillRect(bx, 7, bw * nowK, 18);
    ctx.fillStyle = qk >= 1 ? '#5fd27a' : '#ffd34a';
    ctx.fillRect(bx, 7, bw * qk, 18);
    ctx.strokeStyle = '#ddd';
    ctx.strokeRect(bx, 7, bw, 18);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#111';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText(`売った ¥${Math.round(s.sold)} / ノルマ ¥${s.quota}` + (s.sold >= s.quota ? '　達成' : `　あと ¥${Math.round(s.quota - s.sold)}`), bx + bw / 2, 16.5);
    ctx.textAlign = 'left';
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#c9a0ff';
    ctx.fillText(`クレジット ${s.credits}`, bx + bw + 12, 16);
    // 道具の段
    const u = s.upgrades;
    drawPickIcon(ctx, bx + bw + 110, 4, 22, Math.min(4, u.pick + 1));
    ctx.fillStyle = '#ccc';
    ctx.fillText(`×${s.power.toFixed(2)}　袋${s.bagCap}　棚${s.shelfCap === 99999 ? '∞' : s.shelfCap}${u.frame ? '　背負子' + u.frame : ''}${u.early ? '　早起き' + u.early : ''}`, bx + bw + 136, 16);
    // 2 行目: 今日の時計と帰り
    const ty = 40;
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#9ad8ff';
    const dayTxt = s.phase === 'mine' ? `${s.day} 日目` : s.phase === 'sell' ? '売る日' : s.phase === 'shop' ? '店' : '終わり';
    ctx.fillText(dayTxt, 10, ty);
    const cx0 = 70;
    const cw = 390;
    ctx.fillStyle = '#2a2630';
    ctx.fillRect(cx0, ty - 9, cw, 18);
    if (s.phase === 'mine') {
      const leftT = Math.max(0, s.dayLen - s.dayTick);
      const k = leftT / s.dayLen;
      ctx.fillStyle = k < 0.17 ? '#ff7a5a' : '#6fb8ff';
      ctx.fillRect(cx0, ty - 9, cw * k, 18);
      // 帰りの印（今の袋で地上まで）
      const hk = Math.min(1, (s.homeTicks * 1.12) / s.dayLen);
      if (s.player.y > s.surfY) {
        ctx.fillStyle = 'rgba(255,80,80,0.75)';
        ctx.fillRect(cx0, ty - 9, cw * hk, 18);
      }
      ctx.strokeStyle = '#ddd';
      ctx.strokeRect(cx0, ty - 9, cw, 18);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      const back = s.player.y > s.surfY ? `　地上まで ${s.homeSteps} 歩＝${(s.homeTicks / 10).toFixed(1)} 秒` : '　地上';
      ctx.fillText(`日暮れまで ${(leftT / 10).toFixed(0)} 秒${back}`, cx0 + cw / 2, ty + 0.5);
      ctx.textAlign = 'left';
    }
    // 袋
    ctx.font = '13px sans-serif';
    drawSack(ctx, cx0 + cw + 22, ty, 22, s.bagW / Math.max(1, s.bagCap));
    const bagYen = s.player.bag.reduce((a, k) => a + oreYen(k), 0);
    ctx.fillStyle = s.bagW >= s.bagCap ? '#ffb070' : '#ddd';
    ctx.fillText(`袋 ${s.bagW}/${s.bagCap}（¥${bagYen}）1 歩 ${(s.stepTicks / 10).toFixed(2)} 秒`, cx0 + cw + 38, ty);
    // 3 行目: 売り値の帯と倉庫
    const ry = 60;
    const rates = RATES();
    if (s.phase !== 'mine') rates[3] = s.rate;
    drawRateStrip(ctx, 10, ry, 300, 38, rates, s.phase === 'mine' ? s.day : 4, now, s.phase === 'mine' ? [s.fcLo, s.fcHi] : undefined);
    const sx = 324;
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = s.stockW >= s.shelfCap ? '#ff8a6a' : '#ffd98a';
    ctx.fillText(`倉庫 ${s.stockW}/${s.shelfCap === 99999 ? '∞' : s.shelfCap}`, sx, ry + 10);
    let ix = sx + 92;
    for (let k = 1; k <= 4; k++) {
      oreOverlayIcon(ctx, ix, ry + 2, 16, k, now);
      ctx.fillStyle = '#ddd';
      ctx.font = '13px sans-serif';
      ctx.fillText(`×${s.stock[k]}`, ix + 19, ry + 10);
      ix += 50;
    }
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#c8ccd4';
    const atDepot = s.phase === 'mine' && s.player.y === s.surfY && s.player.x <= DEPOT_X;
    ctx.fillText(
      (s.phase === 'mine'
        ? `今売ると ¥${Math.round(stockYen * s.rate)}（${Math.round(s.rate * 100)}%）・売る日なら ¥${Math.round(stockYen * s.fcLo)}〜${Math.round(stockYen * s.fcHi)}`
        : `今売ると ¥${Math.round(stockYen * s.rate)}（相場 ${Math.round(s.rate * 100)}%）`) + (atDepot ? '　［売り場の前: 1〜4 で 1 つ・R 袋の分を空ける・T ノルマまで・G 全部］' : ''),
      sx,
      ry + 30,
    );
    ctx.restore();
  }

  /**
   * 売り場の上の札（地上で売り場に近い時）: 「今確定すると ¥／売る日なら ¥lo〜¥hi」を大きく、
   * その下に予報の幅の棒と「ノルマに届く相場の線」（下限より左なら安全の緑）。ワールド座標で描く
   */
  private drawCounterBoard(s: GameState, ground: number): void {
    const p = s.player;
    if (p.y !== s.surfY || p.x > DEPOT_X + 3) return;
    const ctx = this.ctx;
    const stockYen = s.stock.reduce((a, n, k) => a + n * oreYen(k), 0);
    const bagYen = p.bag.reduce((a, k) => a + oreYen(k), 0);
    const have = stockYen + (p.x <= DEPOT_X ? 0 : bagYen);
    const w = 274;
    const h = 82;
    const cx = COUNTER_X * S + S / 2;
    const x = Math.max(4, Math.min(cx - w / 2, SHAFT_X[1] * S - S * 3.6 - w));
    const y = Math.max(4, ground - S * 1.25 - h);
    const a = p.x <= DEPOT_X ? 1 : 0.55;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(10,10,16,0.88)';
    ctx.fillRect(x, y, w, h);
    const need = s.quota - s.sold;
    const needRate = have > 0 ? need / have : 99;
    const done = need <= 0;
    const miss = done ? 0 : needRate <= s.fcLo ? 0 : needRate >= s.fcHi ? 1 : (needRate - s.fcLo) / Math.max(1e-6, s.fcHi - s.fcLo);
    ctx.strokeStyle = done || miss <= 0 ? '#5fd27a' : miss >= 1 ? '#ff6b6b' : '#ffd34a';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#9ad8ff';
    const t1 = `今確定 ¥${Math.round(have * s.rate)}`;
    ctx.fillText(t1, x + 10, y + 16);
    const t1w = ctx.measureText(t1).width;
    ctx.font = '11px sans-serif';
    ctx.fillText(`（${Math.round(s.rate * 100)}%）`, x + 12 + t1w, y + 17);
    ctx.textAlign = 'right';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#ffd34a';
    ctx.fillText(`売る日 ¥${Math.round(have * s.fcLo)}〜${Math.round(have * s.fcHi)}`, x + w - 10, y + 16);
    // 予報の幅の棒と届く相場の線
    drawRangeBar(ctx, x + 14, y + 30, w - 28, 12, s.fcLo, s.fcHi, done ? 0 : needRate, [TUNE.mktLo - 0.1, TUNE.mktHi + 0.1], { v: s.rate, label: '今日' });
    ctx.textAlign = 'center';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = done || miss <= 0 ? '#7dff9a' : miss >= 1 ? '#ff8a8a' : '#ffe066';
    const txt = done
      ? `ノルマは達成済み — 残りは持ち越すか売るか`
      : have <= 0
        ? `在庫なし — あと ¥${Math.round(need)}`
        : miss <= 0
          ? `届く相場 ${Math.round(needRate * 100)}% ＜ 予報の下限 — 待っても安全`
          : miss >= 1
            ? `届く相場 ${Math.round(needRate * 100)}% ＞ 予報の上限 — 足りない、もっと掘る`
            : `届く相場 ${Math.round(needRate * 100)}% — 売る日に届かない見込み ${Math.round(miss * 100)}%` + (have * s.rate >= need ? '（今確定なら届く）' : '');
    ctx.fillText(txt, x + w / 2, y + h - 10, w - 12);
    ctx.restore();
  }

  private drawSellPanel(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const x = 120;
    const y = HUD_H + 70;
    const w = W - 240;
    const h = 300;
    ctx.save();
    ctx.fillStyle = 'rgba(8,8,14,0.9)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#ffd34a';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = '#ffd34a';
    const rolling = this.roll.active(now);
    const land = this.roll.landed(now);
    if (land > 0) ctx.font = `bold ${Math.round(22 + 10 * land)}px sans-serif`;
    ctx.fillStyle = rolling ? '#c8ccd4' : s.rate >= 1 ? '#ffd34a' : s.rate < rateOf(3) ? '#ff9a8a' : '#ffd34a';
    ctx.fillText(s.phase === 'over' ? 'ノルマに届かなかった' : rolling ? `売る日 — 今日の相場は… ${Math.round(s.rate * 100)}%` : `売る日 — 今日の相場 ${Math.round(s.rate * 100)}%`, x + w / 2, y + 26);
    ctx.font = 'bold 22px sans-serif';
    // ノルマの棒
    const k = Math.min(1, s.sold / Math.max(1, s.quota));
    const stockYen = s.stock.reduce((a, n, q) => a + n * oreYen(q), 0);
    ctx.fillStyle = '#2a2630';
    ctx.fillRect(x + 30, y + 52, w - 60, 26);
    ctx.fillStyle = 'rgba(255,211,74,0.3)';
    ctx.fillRect(x + 30, y + 52, (w - 60) * Math.min(1, (s.sold + stockYen * s.rate) / s.quota), 26);
    ctx.fillStyle = k >= 1 ? '#5fd27a' : '#ffd34a';
    ctx.fillRect(x + 30, y + 52, (w - 60) * k, 26);
    ctx.strokeStyle = '#ddd';
    ctx.strokeRect(x + 30, y + 52, w - 60, 26);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(`¥${Math.round(s.sold)} / ノルマ ¥${s.quota}` + (s.sold >= s.quota ? `　越えた ¥${Math.round(s.sold - s.quota)} → クレジット ${TUNE.creditBase}＋${Math.floor((s.sold - s.quota) * TUNE.creditK)}` : `　あと ¥${Math.round(s.quota - s.sold)}`), x + w / 2, y + 65);
    // 在庫の行
    for (let q = 1; q <= 4; q++) {
      const ry = y + 100 + (q - 1) * 36;
      oreOverlayIcon(ctx, x + 40, ry - 14, 28, q, now);
      ctx.textAlign = 'left';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillStyle = ORE_COLOR[q];
      ctx.fillText(`${q}　${ORE_NAME[q]} ×${s.stock[q]}`, x + 80, ry);
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#ddd';
      ctx.fillText(`1 つ ¥${Math.round(oreYen(q) * s.rate)}（重さ ${oreW(q)}、重さあたり ¥${((oreYen(q) * s.rate) / oreW(q)).toFixed(1)}）　計 ¥${Math.round(s.stock[q] * oreYen(q) * s.rate)}`, x + 200, ry);
    }
    ctx.textAlign = 'center';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#c8ccd4';
    ctx.fillText(`倉庫 ${s.stockW}/${s.shelfCap}・売らずに残した分は次のノルマへ持ち越す（棚は空かない）`, x + w / 2, y + h - 46);
    ctx.fillStyle = '#9ad8ff';
    ctx.fillText(s.phase === 'over' ? 'Enter でもう一度' : '1〜4: 1 つ売る ｜ T: ノルマに届くまで ｜ G: 全部 ｜ Enter: 締めて判定', x + w / 2, y + h - 20);
    ctx.restore();
  }

  private drawShop(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const x = 60;
    const y = HUD_H + 70;
    const w = W - 120;
    const h = 300;
    ctx.save();
    ctx.fillStyle = 'rgba(8,8,14,0.92)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#c9a0ff';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = '#c9a0ff';
    ctx.fillText(`店 — クレジット ${s.credits}　次のノルマ ¥${s.quota}`, x + w / 2, y + 26);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#c8ccd4';
    const j = this.judgeCard?.j;
    ctx.fillText(j ? `越えた ¥${Math.round(j.excess)} → クレジット +${j.credits}・品の数 ${j.items}（越えた ¥${TUNE.itemsPer} ごとに +1）` : '', x + w / 2, y + 50);
    const n = Math.max(1, s.shop.length);
    const cw = Math.min(170, (w - 40) / n - 10);
    for (let i = 0; i < s.shop.length; i++) {
      const it = s.shop[i];
      const cx = x + w / 2 + (i - (n - 1) / 2) * (cw + 10);
      const cy = y + 150;
      const can = s.credits >= it.cost;
      const pulse = can ? 0.5 + 0.5 * Math.sin(now / 300 + i) : 0;
      ctx.fillStyle = can ? '#1f1a2c' : '#18161c';
      ctx.fillRect(cx - cw / 2, cy - 70, cw, 140);
      ctx.strokeStyle = can ? `rgba(201,160,255,${0.6 + 0.4 * pulse})` : '#444';
      ctx.lineWidth = can ? 2.5 : 1;
      ctx.strokeRect(cx - cw / 2, cy - 70, cw, 140);
      if (it.id === 'pick') drawPickIcon(ctx, cx - 18, cy - 60, 36, Math.min(4, it.lv + 1));
      else if (it.id === 'bag' || it.id === 'frame') drawSack(ctx, cx, cy - 40, 36, it.id === 'bag' ? 1 : 0.5);
      else if (it.id === 'shelf') drawStorehouse(ctx, cx, cy - 22, 26, 0.6);
      else {
        ctx.fillStyle = '#fff1a8';
        ctx.beginPath();
        ctx.arc(cx, cy - 42, 14, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = 'bold 15px sans-serif';
      ctx.fillStyle = can ? '#fff' : '#888';
      ctx.fillText(`${i + 1}　${UPG_NAME[it.id]} 段${it.lv}`, cx, cy + 4);
      ctx.font = '13px sans-serif';
      ctx.fillStyle = can ? '#c8ccd4' : '#777';
      ctx.fillText(UPG_DESC[it.id], cx, cy + 26);
      ctx.font = 'bold 15px sans-serif';
      ctx.fillStyle = can ? '#c9a0ff' : '#a05050';
      ctx.fillText(`${it.cost}`, cx, cy + 50);
    }
    if (!s.shop.length) {
      ctx.font = '15px sans-serif';
      ctx.fillStyle = '#888';
      ctx.fillText('（品は売り切れ）', x + w / 2, y + 150);
    }
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#9ad8ff';
    ctx.fillText('1〜5: 買う ｜ Enter: 店を出て次のノルマへ', x + w / 2, y + h - 18);
    ctx.restore();
  }

  private drawLegend(s: GameState): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const y = HUD_H + VIEW_H * S;
    ctx.fillStyle = '#121016';
    ctx.fillRect(0, y, W, LEG_H);
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, q) => drawPlayer(c, x + q / 2, yy + q / 2, q, { tool: 'pick', lamp: true }) },
      { label: '土', draw: (c, x, yy, q) => tileDirt(c, x, yy, q, 1, 1) },
      { label: '石', draw: (c, x, yy, q) => tileRock(c, x, yy, q, 1, 1, LAYER_ROCK[2]) },
      { label: '硬岩', draw: (c, x, yy, q) => tileRock(c, x, yy, q, 1, 1, LAYER_ROCK[3]) },
      { label: '深岩', draw: (c, x, yy, q) => tileRock(c, x, yy, q, 1, 1, LAYER_ROCK[4]) },
      { label: '岩盤', draw: (c, x, yy, q) => tileRock(c, x, yy, q, 1, 1, '#24222a') },
      ...[1, 2, 3, 4].map((k) => ({ label: `${ORE_NAME[k]} ¥${oreYen(k)}/${oreW(k)}`, draw: (c: CanvasRenderingContext2D, x: number, yy: number, q: number) => oreOverlayIcon(c, x, yy, q, k, 0) })),
      { label: 'はしご', draw: (c, x, yy, q) => tileTunnel(c, x, yy, q, 1, 1, true, false) },
      { label: '倉庫', draw: (c, x, yy, q) => drawStorehouse(c, x + q / 2, yy + q, q * 0.6, 0.5) },
      { label: '売り場', draw: (c, x, yy, q) => drawSellCounter(c, x + q / 2, yy + q, q * 0.7, 1) },
    ];
    void s;
    drawLegend(ctx, 8, y + 6, 22, items, W - 16);
  }
}

/** 凡例・HUD 用: 層の地に鉱石の粒 */
function oreOverlayIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k: number, now: number): void {
  if (k <= 1) tileDirt(ctx, x, y, s, 3, 5);
  else tileRock(ctx, x, y, s, 3, 5, LAYER_ROCK[k]);
  oreOverlay(ctx, x, y, s, 3, 5, k, now / 1000);
}
