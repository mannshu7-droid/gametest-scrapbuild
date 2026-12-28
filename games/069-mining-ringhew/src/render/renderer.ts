import type { GameEvents, GameState } from '../core/types';
import { MAX_RING, RING_NAME, TUNE, hitsFor, oreYen, skillNeed, wallHp } from '../core/game';
import {
  ORE_COLOR,
  RING_ROCK,
  TIER_COLOR,
  drawHitTag,
  drawLegend,
  drawOutpost,
  drawPickIcon,
  drawPlayer,
  drawRingCore,
  drawRingLabel,
  drawShadow,
  oreOverlay,
  tileRingFloor,
  tileRingRock,
  type LegendItem,
} from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, Shake, SmoothValue, easeOutBack, hereMarker } from './juice';

const S = 32;
const VIEW_W = 25;
const VIEW_H = 17;
const HUD_H = 100;
const LEG_H = 58;
/** 輪の番号 → 鉱石の絵（oreOverlay の 1 銅・2 銀・3 金・4 宝石） */
const ORE_OF_RING = [0, 1, 2, 3, 4, 5];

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
  private forgePulse = -1e9;
  private now = 0;
  private cam = { x: 0, y: 0 };
  /** 打数が減った知らせ（強調の残り時間） */
  private hitsDrop = -1e9;
  /** F・O が効かなかった時の短い字（HUD の横） */
  private denied: { text: string; at: number } | null = null;
  /** v0.3.0: 段 4 を鍛えた瞬間（見えている黒岩の札を一斉に「弾く → n」へ） */
  private armorBreak = -1e9;
  private armorFrom = 0;
  private armorFromOre = 0;
  /** ゲームの時刻（ms、tick×100）。帯の古さはこれで測る（早送りの後に古い帯が出ない） */
  private gameMs = 0;
  /** 最後に掘った鉱石の輪（「今の輪」。割の札はこれと比べる） */
  private lastOreRing = 0;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W * S;
    canvas.height = VIEW_H * S + HUD_H + LEG_H;
    this.ctx = canvas.getContext('2d')!;
  }

  reset(): void {
    this.lastOreRing = 0;
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.camX.v = null;
    this.camY.v = null;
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
    for (const h of ev.hits) {
      if (h.ore && h.broke) this.lastOreRing = h.ring;
      const wx = h.x * S + S / 2;
      const wy = h.y * S + S / 2;
      this.lastSwing = now;
      this.flash.hit(`t${h.x},${h.y}`, now, 110);
      const col = RING_ROCK[h.ring] ?? '#777';
      if (h.broke) {
        this.parts.emit(wx, wy, { count: h.ore ? 22 : 14, colors: [col, '#cbb79a', '#3a3029'], speed: [60, 190], life: [0.35, 0.8], size: [2, 5], drag: 3 });
        this.parts.emit(wx, wy, { count: 6, colors: ['rgba(200,180,150,0.5)'], shape: 'smoke', speed: [10, 40], life: [0.5, 1], size: [8, 14] });
        this.shake.add(h.ore ? 0.22 : 0.1 + h.ring * 0.03);
        if (h.ore) {
          const gem = ORE_COLOR[ORE_OF_RING[h.ring]] ?? '#fff';
          this.parts.emit(wx, wy, { count: 14, colors: [gem, '#ffffff'], shape: 'spark', speed: [80, 220], life: [0.3, 0.7], size: [2, 4] });
          this.floats.add(wx, wy - 10, `+${RING_NAME[h.ring]}の鉱石 ¥${oreYen(h.ring)}`, gem, 14, 1.1);
        }
      } else {
        this.parts.emit(wx - (h.x - s.player.x) * 10, wy - (h.y - s.player.y) * 10, { count: 5, colors: [col, '#d8c8a8'], speed: [40, 120], life: [0.2, 0.45], size: [2, 3], drag: 4 });
        this.floats.addMerge(wx, wy - 14, `あと${h.left}`, h.left <= 2 ? '#7dff9a' : '#ffd08a', 12, 0.5, 30);
      }
    }
    for (const d of ev.deposits) {
      const wx = d.x * S + S / 2;
      const wy = d.y * S + S / 2;
      this.floats.add(wx, wy - 22, `+¥${d.yen}`, '#ffe066', 22, 1.4);
      this.parts.emit(wx, wy, { count: 10 + d.n * 3, colors: ['#ffd34a', '#fff1a0'], shape: 'circle', speed: [60, 160], life: [0.5, 0.9], size: [2, 4], gravity: 240, angle: -Math.PI / 2, spread: 1.6 });
      this.shake.add(Math.min(0.35, 0.08 + d.yen / 900));
      if (d.outpost) this.flash.hit('out' + d.x + ',' + d.y, now, 200);
    }
    if (ev.skillUp) {
      const b = ev.skillUp.hitsBefore;
      const a = ev.skillUp.hitsAfter;
      let msg = `腕前 Lv${ev.skillUp.skill}`;
      for (let r = 4; r >= 1; r--)
        if (a[r] < b[r]) {
          msg += `　${RING_NAME[r]}の壁 ${b[r]}打→${a[r]}打`;
          this.hitsDrop = now;
          break;
        }
      this.push_(msg, '#7dff9a', 'skill', now);
      this.floats.add(s.player.x * S + S / 2, s.player.y * S - 18, `腕前 Lv${ev.skillUp.skill}`, '#7dff9a', 16, 1.2);
    }
    if (ev.forged) {
      const f = ev.forged;
      const changes: string[] = [];
      for (let r = 1; r <= MAX_RING; r++) if (f.hitsAfter[r] < f.hitsBefore[r]) changes.push(`${RING_NAME[r]} ${f.hitsBefore[r]}→${f.hitsAfter[r]}`);
      this.push_(`道具を鍛えた 段${f.tier}（−¥${f.cost}）　${changes.slice(-2).join('　')}打`, TIER_COLOR[f.tier], 'forge' + f.tier, now);
      this.shake.add(0.5);
      this.forgePulse = now;
      if (f.tier === 4) {
        this.armorBreak = now;
        this.armorFrom = f.hitsBefore[5];
        this.armorFromOre = hitsFor(5, true, 3, s.player.skill);
      }
      this.hitsDrop = now;
      this.parts.emit(s.cx * S + S / 2, (s.cy - 0.55) * S + S / 2, { count: 40, colors: [TIER_COLOR[f.tier], '#fff6d0', '#ff9a3c'], shape: 'spark', speed: [90, 280], life: [0.4, 1], size: [2, 4] });
    }
    if (ev.placed) {
      this.push_(`出張所を置いた（−¥${ev.placed.cost}）　ここで預けられる`, '#ffb070', 'out' + ev.placed.x, now);
      this.parts.emit(ev.placed.x * S + S / 2, ev.placed.y * S + S / 2, { count: 26, colors: ['#9a6a36', '#e25b4a', '#ffdc7a'], speed: [60, 180], life: [0.4, 0.8], size: [2, 4], drag: 3 });
      this.shake.add(0.25);
    }
    if (ev.enteredRing) this.push_(`第${ev.enteredRing}の輪「${RING_NAME[ev.enteredRing]}」へ　鉱石 ¥${oreYen(ev.enteredRing)}`, '#9ad8ff', 'ring' + ev.enteredRing, now);
    if (ev.bagFull) this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 24, '袋がいっぱい！', '#ffb070', 13, 0.9, 50);
    if (ev.lowStamina) {
      this.push_('帰り分の体力ぎりぎり！ 今すぐ帰る', '#ff6b6b', 'low', now);
      this.lastHurt = now;
    }
    if (ev.denied) {
      const d = ev.denied;
      const what = d.what === 'forge' ? '鍛える' : '出張所';
      const why =
        d.why === 'far' ? '拠点（炉）の隣で' : d.why === 'money' ? `¥${d.need} 足りない` : d.why === 'max' ? 'もう上がない' : d.why === 'near' ? `拠点から ${TUNE.outMinDist} マス以上で` : '出張所どうしは 3 マス離す';
      this.denied = { text: `${what}: ${why}`, at: now };
      this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 26, why, '#ff9a8a', 13, 1, 60);
    }
    if (ev.ringDone) {
      const next = Math.min(MAX_RING, ev.ringDone + 1);
      this.push_(`「${RING_NAME[ev.ringDone]}」の鉱石を掘り尽くした → 次は第${next}の輪「${RING_NAME[next]}」（¥${oreYen(next)}）`, '#ffcf6a', 'done' + ev.ringDone, now);
    }
    if (ev.ended) {
      const m = s.metrics;
      this.push_(`終わり　点 ¥${Math.round(m.score)}` + (ev.ended.lost ? `（袋の ¥${ev.ended.lost} は失った）` : ''), '#ffe066', 'end', now);
    }
  }

  draw(s: GameState, now: number, dt: number): void {
    this.now = now;
    const ctx = this.ctx;
    const W = this.canvas.width;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const p = s.player;
    const pi = this.interp.get('p', p.x, p.y, now);
    const tx = this.camX.update(pi.x * S + S / 2 - (VIEW_W * S) / 2, dt);
    const ty = this.camY.update(pi.y * S + S / 2 - (VIEW_H * S) / 2, dt);
    const sh = this.shake.offset(now, 8);
    this.cam = { x: tx, y: ty };
    ctx.fillStyle = '#0b0a09';
    ctx.fillRect(0, 0, W, this.canvas.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, VIEW_H * S);
    ctx.clip();
    ctx.translate(-tx + sh.x, HUD_H - ty + sh.y);
    const x0 = Math.max(0, Math.floor(tx / S) - 1);
    const y0 = Math.max(0, Math.floor(ty / S) - 1);
    const x1 = Math.min(s.w - 1, x0 + VIEW_W + 2);
    const y1 = Math.min(s.h - 1, y0 + VIEW_H + 2);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * s.w + x;
        const c = s.cell[i];
        const r = s.ring[i];
        const X = x * S;
        const Y = y * S;
        if (c === 0 || c === 4) tileRingFloor(ctx, X, Y, S, x, y, Math.min(5, r));
        else if (c === 3) {
          ctx.fillStyle = '#0f0f14';
          ctx.fillRect(X, Y, S, S);
          ctx.fillStyle = '#1c1c26';
          ctx.fillRect(X + 3, Y + 3, S - 6, S - 6);
        } else {
          const max = (c === 2 ? TUNE.oreHp : 1) * wallHp(r);
          const dmg = max > 0 ? 1 - s.hp[i] / max : 0;
          tileRingRock(ctx, X, Y, S, x, y, r, dmg);
          if (c === 2) oreOverlay(ctx, X, Y, S, x, y, ORE_OF_RING[r], now / 1000);
          const fl = this.flash.level(`t${x},${y}`, now, 110);
          if (fl > 0) {
            ctx.fillStyle = `rgba(255,255,255,${0.45 * fl})`;
            ctx.fillRect(X, Y, S, S);
          }
        }
      }
    // 輪の境目（v0.2.0: 太い二重の円と、上下左右に「第n の輪 名前 ¥」の札。次の輪の色で描く）
    ctx.save();
    const rs = [TUNE.r1, TUNE.r2, TUNE.r3, TUNE.r4];
    const rc = ['#d0a060', '#e08a6a', '#b8c0cc', '#8aa8ff', '#c98aff'];
    const ccx = s.cx * S + S / 2;
    const ccy = s.cy * S + S / 2;
    for (let k = 0; k < rs.length; k++) {
      const next = k + 2;
      if (next > MAX_RING || rs[k] >= (next === 5 ? TUNE.r5 : 99)) continue;
      const R = rs[k] * S - S * 0.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 6;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(ccx, ccy, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = rc[k + 1] + 'cc';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.arc(ccx, ccy, R, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    for (let k = 0; k < rs.length; k++) {
      const next = k + 2;
      if (next > MAX_RING || rs[k] >= (next === 5 ? TUNE.r5 : 99)) continue;
      const R = rs[k] * S - S * 0.5;
      const lab = `第${next}の輪 ${RING_NAME[next]} ¥${oreYen(next)}` + (next === 5 ? '（段4から）' : '');
      // v0.3.0: 隣り合う輪の札が左右の端で重ならないよう、1 つおきに 45° ずらす（上下左右 ↔ 斜め 4 つ）
      const off = k % 2 ? Math.PI / 4 : 0;
      for (let q = 0; q < 4; q++) {
        const ang = off + (q * Math.PI) / 2;
        drawRingLabel(ctx, ccx + Math.cos(ang) * R, ccy + Math.sin(ang) * R, lab, rc[k + 1]);
      }
    }
    // 拠点・出張所
    drawRingCore(ctx, s.cx * S + S / 2, s.cy * S + S / 2, S, p.tier, now, Math.max(0, 1 - (now - this.forgePulse) / 600));
    for (const o of s.outposts) drawOutpost(ctx, o.x * S, o.y * S, S, now, Math.min(1, o.got / 300), this.flash.level('out' + o.x + ',' + o.y, now, 200));
    // v0.3.0: 段 4 を鍛えた瞬間、見えている黒岩（床に面した壁・鉱石）の札を一斉に「弾く → n」へ光らせる（1.8 秒）
    const ab = (now - this.armorBreak) / 1800;
    if (ab >= 0 && ab < 1) {
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const i = y * s.w + x;
          const c = s.cell[i];
          if ((c !== 1 && c !== 2) || s.ring[i] !== 5) continue;
          let open = false;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const j = (y + dy) * s.w + x + dx;
            if (j >= 0 && j < s.cell.length && s.cell[j] === 0) open = true;
          }
          if (!open) continue;
          // 内から外へ波のように（拠点からの距離で少し遅らせる）
          const dly = Math.min(0.35, (Math.sqrt((x - s.cx) ** 2 + (y - s.cy) ** 2) - TUNE.r4) * 0.04);
          const k = (ab - dly) / (1 - dly);
          if (k < 0) continue;
          const X = x * S + S / 2;
          const Y = y * S + S / 2;
          const a = k > 0.8 ? (1 - k) / 0.2 : 1;
          ctx.save();
          ctx.globalAlpha = Math.max(0, a);
          if (k < 0.3) {
            ctx.fillStyle = `rgba(217,160,255,${0.5 * (1 - k / 0.3)})`;
            ctx.fillRect(X - S / 2, Y - S / 2, S, S);
            drawHitTag(ctx, X, Y, c === 2 ? this.armorFromOre : this.armorFrom, false, { text: '弾く', color: '#d9a0ff' });
          } else {
            const pop = k < 0.4 ? easeOutBack((k - 0.3) / 0.1) : 1;
            ctx.fillStyle = `rgba(255,255,255,${0.35 * Math.max(0, 1 - (k - 0.3) / 0.3)})`;
            ctx.fillRect(X - S / 2, Y - S / 2, S, S);
            ctx.translate(X, Y);
            ctx.scale(pop, pop);
            drawHitTag(ctx, 0, 0, c === 2 ? s.hitsOre[5] : s.hitsWall[5], true, { text: '効く！', color: '#7dff9a' });
          }
          ctx.restore();
        }
    }
    // 隣の壁の打数の札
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
      const full = c === 2 ? s.hitsOre[s.ring[i]] : s.hitsWall[s.ring[i]];
      const max = (c === 2 ? TUNE.oreHp : 1) * wallHp(s.ring[i]);
      const left = Math.max(1, Math.round((full * s.hp[i]) / max));
      const facing = p.face.dx === dx && p.face.dy === dy;
      // v0.2.0: 鍛えれば何打になるかを札の下に（黒岩は「段4から」）。打数が半分以下になる時だけ
      const nextFull = c === 2 ? s.hitsOreNext[s.ring[i]] : s.hitsWallNext[s.ring[i]];
      const nextLeft = Math.max(1, Math.round((nextFull * s.hp[i]) / max));
      let sub: { text: string; color: string } | null = null;
      if (s.ring[i] === 5 && p.tier < 4) sub = { text: '弾く 段4から', color: '#d9a0ff' };
      else if (p.tier < 4 && left >= 6 && nextLeft * 2 <= left) sub = { text: `鍛えれば ${nextLeft}`, color: '#ffd34a' };
      drawHitTag(ctx, nx * S + S / 2, ny * S + S / 2, left, facing, facing ? sub : null);
    }
    // 自分
    const swingK = Math.max(0, 1 - (now - this.lastSwing) / 260);
    const face = p.face.dx !== 0 ? p.face.dx : pi.face;
    drawShadow(ctx, pi.x * S + S / 2, pi.y * S + S * 0.92, S * 0.6);
    drawPlayer(ctx, pi.x * S + S / 2, pi.y * S + S / 2, S * 1.05, {
      face,
      tool: 'pick',
      lamp: true,
      walk: pi.walk,
      swing: swingK > 0 ? 1 - swingK : 0,
      squash: swingK > 0.6 ? -0.08 : 0,
      idle: now,
      glow: p.bag.length >= TUNE.bag ? '#ffb070' : null,
      body: TIER_COLOR[p.tier],
    });
    // 袋の中身（頭上の小さな粒）
    for (let k = 0; k < p.bag.length; k++) {
      ctx.fillStyle = ORE_COLOR[ORE_OF_RING[p.bag[k]]] ?? '#fff';
      ctx.beginPath();
      ctx.arc(pi.x * S + S / 2 - ((p.bag.length - 1) * 5) / 2 + k * 5, pi.y * S - 6, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    this.parts.draw(ctx, 0, 0);
    ctx.restore();

    // 地下の暗さ（自分のランプ・炉・出張所の明かりだけ抜く）
    const spots = [
      { x: pi.x * S + S / 2 - tx, y: pi.y * S + S / 2 - ty + HUD_H, r: S * 5.2, power: 1, flicker: 0.05 },
      { x: s.cx * S + S / 2 - tx, y: s.cy * S + S / 2 - ty + HUD_H, r: S * 5, power: 1, flicker: 0.08 },
      ...s.outposts.map((o) => ({ x: o.x * S + S / 2 - tx, y: o.y * S + S / 2 - ty + HUD_H, r: S * 3, power: 0.9, flicker: 0.1 })),
    ];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, VIEW_H * S);
    ctx.clip();
    this.light.draw(ctx, 0, 0, W, this.canvas.height, 0.58, '#05060c', spots, now);
    // 数字のポップは暗さの上に（暗い所の「+¥」も読める）
    ctx.translate(-tx + sh.x, HUD_H - ty + sh.y);
    this.floats.draw(ctx, 0, 0);
    ctx.restore();
    this.drawMinimap(s);
    this.drawHud(s, now);
    this.drawLegend(s);
    // 帯の文字
    const bn = this.banners.get(now, 2400, 6000, s.tick * 100);
    if (bn) {
      const k = bn.k;
      const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.8 ? (1 - k) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, a));
      ctx.font = 'bold 22px sans-serif';
      const txt = bn.b.text + (bn.b.n > 1 ? ` ×${bn.b.n}` : '');
      const tw = ctx.measureText(txt).width + 40;
      const by = HUD_H + 40;
      ctx.fillStyle = 'rgba(10,10,16,0.82)';
      ctx.fillRect(W / 2 - tw / 2, by - 22, tw, 44);
      ctx.strokeStyle = bn.b.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(W / 2 - tw / 2, by - 22, tw, 44);
      ctx.fillStyle = bn.b.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, W / 2, by + 1);
      ctx.restore();
    }
    // 帰り分ぎりぎりの縁
    const lowK = !s.over && p.bag.length && s.homeDist >= 0 && p.stamina - s.homeCost < 25 ? 0.5 + 0.5 * Math.sin(now / 140) : Math.max(0, 1 - (now - this.lastHurt) / 800);
    if (lowK > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,70,70,${0.55 * lowK})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(5, HUD_H + 5, W - 10, VIEW_H * S - 10);
      ctx.restore();
    }
    if (!s.over) hereMarker(ctx, pi.x * S + S / 2 - tx + sh.x, pi.y * S + S - ty + HUD_H + sh.y, S, now);
    if (s.over) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, HUD_H, W, VIEW_H * S);
      ctx.fillStyle = '#ffe066';
      ctx.font = 'bold 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`点 ¥${Math.round(s.metrics.score)}`, W / 2, HUD_H + VIEW_H * S * 0.42);
      ctx.font = '17px sans-serif';
      ctx.fillStyle = '#e8e8e8';
      const m = s.metrics;
      ctx.fillText(`預けた ¥${m.banked} − 使った ¥${m.spent}（炉 ¥${m.forgeSpent}・出張所 ¥${m.outpostSpent}）${m.lostBag ? `　袋で失った ¥${m.lostBag}` : ''}`, W / 2, HUD_H + VIEW_H * S * 0.42 + 34);
      ctx.fillText(`輪ごと ¥: 土 ${m.yenByRing[1]}・粘土 ${m.yenByRing[2]}・石 ${m.yenByRing[3]}・硬岩 ${m.yenByRing[4]}・黒岩 ${m.yenByRing[5]}　道具 段${m.tier}・腕前 Lv${m.skill}`, W / 2, HUD_H + VIEW_H * S * 0.42 + 60);
      ctx.fillText('Enter でもう一度（次のシード）', W / 2, HUD_H + VIEW_H * S * 0.42 + 90);
      ctx.restore();
    }
  }

  private drawMinimap(s: GameState): void {
    const ctx = this.ctx;
    const k = 2.4;
    const mw = s.w * k;
    // v0.3.0: 段 4 を鍛えた直後は、地図の黒岩の輪が緑に光る（盤面に黒岩が見えていない拠点でも「効く」が分かる）
    const ab0 = (this.now - this.armorBreak) / 2400;
    const ab = ab0 >= 0 && ab0 < 1 ? (1 - ab0) * (0.6 + 0.4 * Math.sin(ab0 * 30)) : 0;
    const X = this.canvas.width - mw - 8;
    const Y = HUD_H + 8;
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#000';
    ctx.fillRect(X - 3, Y - 3, mw + 6, mw + 6);
    for (let y = 0; y < s.h; y++)
      for (let x = 0; x < s.w; x++) {
        const i = y * s.w + x;
        const c = s.cell[i];
        if (c === 3) continue;
        ctx.fillStyle = c === 0 ? '#d8c7a0' : c === 4 ? '#ff9a3c' : c === 2 ? ORE_COLOR[ORE_OF_RING[s.ring[i]]] : RING_ROCK[s.ring[i]];
        ctx.fillRect(X + x * k, Y + y * k, k, k);
        if (ab > 0 && s.ring[i] === 5 && c !== 0) {
          ctx.fillStyle = `rgba(125,255,154,${0.8 * ab})`;
          ctx.fillRect(X + x * k, Y + y * k, k, k);
        }
      }
    for (const o of s.outposts) {
      ctx.fillStyle = '#e25b4a';
      ctx.fillRect(X + o.x * k - 1.5, Y + o.y * k - 1.5, k + 3, k + 3);
    }
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(X + s.player.x * k + k / 2, Y + s.player.y * k + k / 2, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const p = s.player;
    const m = s.metrics;
    ctx.fillStyle = '#15130f';
    ctx.fillRect(0, 0, W, HUD_H);
    ctx.font = 'bold 16px sans-serif';
    ctx.textBaseline = 'middle';
    // 体力の棒と帰り分
    const bw = 260;
    ctx.fillStyle = '#333';
    ctx.fillRect(10, 8, bw, 16);
    const k = p.stamina / TUNE.stamina;
    ctx.fillStyle = k > 0.3 ? '#5fd17a' : k > 0.12 ? '#e0b040' : '#e05050';
    ctx.fillRect(10, 8, bw * k, 16);
    if (s.homeDist > 0) {
      ctx.fillStyle = 'rgba(255,80,80,0.75)';
      ctx.fillRect(10, 8, Math.min(bw, (bw * s.homeCost) / TUNE.stamina), 16);
    }
    ctx.fillStyle = '#fff';
    ctx.fillText(`体力 ${Math.floor(p.stamina)}　帰り ${Math.max(0, Math.ceil(s.homeCost))}（${Math.max(0, s.homeDist)}歩×${s.stepCost.toFixed(2)}）`, 16, 17);
    // 点と袋
    ctx.fillStyle = '#ffe066';
    const free = m.banked - m.spent;
    ctx.fillText(`手持ち ¥${free}（預けた ¥${m.banked}）`, 330, 17);
    const bagYen = p.bag.reduce((a, r) => a + oreYen(r), 0);
    ctx.fillStyle = '#ffd0a0';
    ctx.fillText(`袋 ${p.bag.length}/${TUNE.bag} ¥${bagYen}　重さ 1歩 ${s.stepCost.toFixed(2)}`, 560, 17);
    // 2 行目: 道具・腕前
    drawPickIcon(ctx, 8, 30, 22, p.tier);
    ctx.fillStyle = TIER_COLOR[p.tier];
    ctx.fillText(`段${p.tier}`, 34, 42);
    const need0 = skillNeed(p.skill);
    const need1 = skillNeed(p.skill + 1);
    const sk = p.skill >= TUNE.skillMax ? 1 : (p.xp - need0) / (need1 - need0);
    ctx.fillStyle = '#333';
    ctx.fillRect(80, 35, 120, 12);
    ctx.fillStyle = '#7dff9a';
    ctx.fillRect(80, 35, 120 * sk, 12);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`腕前 Lv${p.skill}`, 84, 42);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = s.nextForgeCost && free >= s.nextForgeCost ? '#ffd34a' : '#999';
    ctx.fillText(s.nextForgeCost ? `F 鍛える ¥${s.nextForgeCost}` : '最高段', 212, 42);
    ctx.fillStyle = s.nextOutpostCost && free >= s.nextOutpostCost ? '#ffb070' : '#999';
    ctx.fillText(s.nextOutpostCost ? `O 出張所 ¥${s.nextOutpostCost}（${s.outposts.length}/${TUNE.outMax}）` : '出張所 3/3', 340, 42);
    ctx.fillStyle = '#bbb';
    ctx.font = '13px sans-serif';
    if (this.denied && now - this.denied.at < 1800) {
      // 効かなかった理由は「歩・打」の場所に 1.8 秒だけ出す
      ctx.fillStyle = `rgba(255,140,120,${1 - (now - this.denied.at) / 1800})`;
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(this.denied.text, 560, 42);
    } else ctx.fillText(`歩 ${m.steps}・打 ${m.hits}`, 560, 42);
    // 3 行目: 打数の表（輪ごとの壁/鉱石・値段・残りの鉱石。減った直後は光る）
    // 4 行目（v0.2.0）: 次の段に鍛えたら何打になるか
    const glow = Math.max(0, 1 - (now - this.hitsDrop) / 1500);
    ctx.font = 'bold 13px sans-serif';
    let x = 10;
    ctx.fillStyle = '#ccc';
    ctx.fillText('壁/鉱石', x, 64);
    ctx.fillText(p.tier < 4 ? `段${p.tier + 1}/割` : '割', x, 86);
    x += 62;
    // v0.3.0: 割（体力 100 あたりの ¥）が一番良い輪に ★。今掘っている輪より外が良くなったら「→ 外へ」
    let best = 0;
    for (let r = 1; r <= MAX_RING; r++) if (s.rate[r] > (s.rate[best] ?? 0)) best = r;
    const hereRing = this.lastOreRing;
    for (let r = 1; r <= MAX_RING; r++) {
      if (r === 5 && TUNE.r5 <= TUNE.r4) continue;
      const left = s.oreLeft[r];
      const txt = `${RING_NAME[r]} ${s.hitsWall[r]}/${s.hitsOre[r]}・¥${oreYen(r)}`;
      ctx.fillStyle = RING_ROCK[r];
      ctx.fillRect(x, 57, 12, 12);
      ctx.strokeStyle = '#888';
      ctx.strokeRect(x + 0.5, 57.5, 11, 11);
      ctx.fillStyle = glow > 0 ? `rgb(${125 + 130 * glow},255,${154 - 50 * glow})` : '#e8e8e8';
      ctx.fillText(txt, x + 16, 64);
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = left === 0 ? '#ff8a6a' : '#999';
      ctx.font = '11px sans-serif';
      ctx.fillText(left === 0 ? '尽きた' : `残${left}`, x + 20 + tw, 64);
      let rx = x + 16;
      if (p.tier < 4) {
        const a = s.hitsWallNext[r];
        const b = s.hitsOreNext[r];
        const better = b < s.hitsOre[r];
        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = better ? '#ffd34a' : '#777';
        const t = `→${a}/${b}`;
        ctx.fillText(t, rx, 86);
        rx += ctx.measureText(t).width + 6;
      }
      const rate = Math.round(s.rate[r]);
      ctx.font = r === best ? 'bold 13px sans-serif' : '12px sans-serif';
      ctx.fillStyle = rate === 0 ? '#666' : r === best ? '#ffe066' : '#9fb0c0';
      ctx.fillText(`${r === best ? '★' : ''}割${rate}`, rx, 86);
      ctx.font = 'bold 13px sans-serif';
      x += r === 4 ? 140 : r === 3 ? 140 : 132;
    }
    if (hereRing >= 1 && best > hereRing && !s.over && s.rate[best] > s.rate[hereRing] * 1.15) {
      // 盤面の左下の札（HUD の列・帯の文字とは重ねない）
      const t = `★ 外の「${RING_NAME[best]}」の方が割が良い（割${Math.round(s.rate[best])} ＞ 今の「${RING_NAME[hereRing]}」${Math.round(s.rate[hereRing])}）`;
      ctx.font = 'bold 13px sans-serif';
      const tw = ctx.measureText(t).width + 14;
      const ty = HUD_H + VIEW_H * S - 30;
      ctx.fillStyle = 'rgba(10,10,16,0.8)';
      ctx.fillRect(6, ty, tw, 22);
      ctx.strokeStyle = `rgba(255,224,102,${0.6 + 0.4 * Math.sin(now / 200)})`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(6.5, ty + 0.5, tw - 1, 21);
      ctx.fillStyle = '#ffe066';
      ctx.fillText(t, 13, ty + 11);
    }
  }

  private drawLegend(_s: GameState): void {
    const ctx = this.ctx;
    const y = HUD_H + VIEW_H * S + 6;
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { tool: 'pick', lamp: true }) },
      { label: '拠点（炉・預け場）', draw: (c, x, yy, s) => drawRingCore(c, x + s / 2, yy + s / 2, s / 3, 0) },
      { label: '出張所', draw: (c, x, yy, s) => drawOutpost(c, x, yy + 2, s - 2) },
      { label: '土', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 1, 1, 1) },
      { label: '粘土', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 2, 1, 2) },
      { label: '石', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 3, 1, 3) },
      { label: '硬岩', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 4, 1, 4) },
      { label: '黒岩（段4から）', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 5, 1, 5) },
      {
        label: '鉱石（外ほど高い）',
        draw: (c, x, yy, s) => {
          tileRingRock(c, x, yy, s, 5, 1, 3);
          oreOverlay(c, x, yy, s, 5, 1, 3, 0);
        },
      },
      { label: '打数の札', draw: (c, x, yy, s) => drawHitTag(c, x + s / 2, yy + s / 2, 3) },
    ];
    drawLegend(ctx, 8, y, 20, items, this.canvas.width - 16);
  }
}
